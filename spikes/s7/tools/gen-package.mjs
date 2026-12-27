// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Generates the spike's test packages into out/ (never committed):
 *
 * - out/package-20p.mbs: 20 A5 pages, one photo per page in the E2-42 record's mixed sizes (20 JPEGs, 50,000,000
 *   bytes asked for, 0.57 to 4.19 MB), a logo PNG on every page and two DejaVu Sans faces. document.json is the v6
 *   fixture leaflet-a5.json of mb-studio-sdk repeated ten times with unique ids, so it validates as a package.
 * - out/package-1004.mbs: the same document naming 977 more small resources of 1 KiB (1,004 entries, P10's limit), for the
 *   size of the central directory and the cost of checking 1,004 local headers.
 *
 * The JPEGs are drawn and encoded by Chromium (gradients, shapes and noise, so they compress like photos and decode
 * like JPEGs), from a fixed seed. Run in the web dev shell: node tools/gen-package.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { writePackage } from '../src/package-writer.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const sdk = resolve(root, '../../../mb-studio-sdk');
const studio = resolve(root, '../..');
const out = resolve(root, 'out');
mkdirSync(out, { recursive: true });

/** The E2-42 harness's sizes (spike/e2-42-harness, spikes/e2-42/bench.mjs). */
function mixedSizes(count, total) {
  let seed = 42;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const weights = Array.from({ length: count }, () => 0.2 + next() * 2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((weight) => Math.floor((weight / sum) * total));
  sizes[0] += total - sizes.reduce((a, b) => a + b, 0);
  return sizes;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function drawImages(targets) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const images = [];
  for (const [index, target] of targets.entries()) {
    const base64 = await page.evaluate(
      async ({ target, seed }) => {
        let state = seed >>> 0;
        const random = () => {
          state = (state + 0x6d2b79f5) >>> 0;
          let t = state;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const draw = async (width, height) => {
          state = seed >>> 0;
          const canvas = new OffscreenCanvas(width, height);
          const g = canvas.getContext('2d');
          const gradient = g.createLinearGradient(0, 0, width, height);
          gradient.addColorStop(0, `hsl(${random() * 360} 60% 55%)`);
          gradient.addColorStop(1, `hsl(${random() * 360} 50% 30%)`);
          g.fillStyle = gradient;
          g.fillRect(0, 0, width, height);
          for (let i = 0; i < 300; i++) {
            g.fillStyle = `hsla(${random() * 360} 70% ${30 + random() * 50}% / 0.35)`;
            g.beginPath();
            g.arc(random() * width, random() * height, 5 + random() * width * 0.12, 0, Math.PI * 2);
            g.fill();
          }
          const image = g.getImageData(0, 0, width, height);
          const data = image.data;
          for (let i = 0; i < data.length; i += 4) {
            const n = (random() - 0.5) * 70;
            data[i] += n;
            data[i + 1] += n;
            data[i + 2] += n;
          }
          g.putImageData(image, 0, 0);
          return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
        };
        let width = 900;
        let height = 600;
        let blob = await draw(width, height);
        for (let pass = 0; pass < 2; pass++) {
          const pixels = target / (blob.size / (width * height));
          width = Math.max(64, Math.round(Math.sqrt(pixels * 1.5)));
          height = Math.max(64, Math.round(width / 1.5));
          blob = await draw(width, height);
        }
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
      },
      { target, seed: 1000 + index },
    );
    images.push(Buffer.from(base64, 'base64'));
  }
  const png = async (width, height, label) =>
    Buffer.from(
      await page.evaluate(
        async ({ width, height, label }) => {
          const canvas = new OffscreenCanvas(width, height);
          const g = canvas.getContext('2d');
          g.fillStyle = '#F4E9DF';
          g.fillRect(0, 0, width, height);
          g.fillStyle = '#B4643C';
          g.beginPath();
          g.arc(width / 2, height / 2, Math.min(width, height) * 0.4, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = '#222';
          g.font = `${Math.round(height / 8)}px sans-serif`;
          g.fillText(label, width * 0.1, height * 0.9);
          const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
          return btoa(String.fromCharCode(...bytes));
        },
        { width, height, label },
      ),
      'base64',
    );
  const logo = await png(256, 256, 'Logo');
  const thumbnail = await png(256, 362, 'Studio');
  await browser.close();
  return { images, logo, thumbnail };
}

/** The leaflet fixture repeated `copies` times, ids made unique per copy, plus a photo and the logo on each page. */
function buildDocument(flat, photos, logo, bold, extra = []) {
  const copies = 10;
  const font = flat.resources[0];
  const fontBytes = Buffer.from(font.dataBase64, 'base64');
  const resources = [
    { sha256: font.sha256, name: font.name, mediaType: font.mediaType, byteLength: font.byteLength },
    { sha256: sha256(bold), name: 'dejavu-sans-700.ttf', mediaType: 'font/ttf', byteLength: bold.length },
    { sha256: sha256(logo), name: 'logo.png', mediaType: 'image/png', byteLength: logo.length },
    ...photos.map((bytes, i) => ({
      sha256: sha256(bytes),
      name: `photo-${String(i + 1).padStart(2, '0')}.jpg`,
      mediaType: 'image/jpeg',
      byteLength: bytes.length,
    })),
    ...extra.map((bytes, i) => ({
      sha256: sha256(bytes),
      name: `extra-${i}.bin`,
      mediaType: 'application/octet-stream',
      byteLength: bytes.length,
    })),
  ];
  const rename = (value, suffix) => {
    if (Array.isArray(value)) return value.map((v) => rename(v, suffix));
    if (value && typeof value === 'object') {
      const copy = {};
      for (const [key, v] of Object.entries(value))
        copy[key] =
          ['id', 'story', 'zone'].includes(key) && typeof v === 'string'
            ? v + suffix
            : key === 'children' && Array.isArray(v) && v.every((c) => typeof c === 'string')
              ? v.map((c) => c + suffix)
              : rename(v, suffix);
      return copy;
    }
    return value;
  };
  const pages = [];
  const stories = [];
  for (let copy = 0; copy < copies; copy++) {
    const suffix = `-c${copy + 1}`;
    for (const page of flat.pages) pages.push(rename(page, suffix));
    for (const story of flat.stories) stories.push({ ...story, id: story.id + suffix });
  }
  pages.forEach((page, i) => {
    const n = i + 1;
    page.name = `Page ${n}`;
    page.elements.splice(1, 0, {
      id: `photo-p${n}`,
      type: 'image',
      name: `Photo ${n}`,
      transform: { x: 8000, y: 60000, width: 132000, height: 88000 },
      resource: resources[3 + i].sha256,
      fit: 'cover',
    });
    page.elements.push({
      id: `logo-p${n}`,
      type: 'image',
      name: 'Logo',
      transform: { x: 120000, y: 186000, width: 16000, height: 16000 },
      resource: resources[2].sha256,
    });
  });
  const document = {
    ...flat,
    id: 'spike-s7-twenty-pages',
    title: 'Spike S7: twenty pages, 50 MB of photos',
    pages,
    stories,
    resources,
    fonts: [
      ...flat.fonts,
      {
        id: 'f-sans-bold',
        family: 'DejaVu Sans',
        weight: 700,
        style: 'normal',
        source: { resource: resources[1].sha256 },
      },
    ],
  };
  const bytes = new Map([
    [font.sha256, fontBytes],
    [resources[1].sha256, bold],
    [resources[2].sha256, logo],
    ...photos.map((b, i) => [resources[3 + i].sha256, b]),
    ...extra.map((b, i) => [resources[3 + photos.length + i].sha256, b]),
  ]);
  return { document, bytes };
}

async function write(name, document, bytes, thumbnail) {
  const json = new TextEncoder().encode(JSON.stringify(document, null, 2));
  const meta = new TextEncoder().encode(
    JSON.stringify({
      generator: { name: 'MakersBrain Studio spike S7', version: '0.0.0' },
      schemaVersion: document.version,
      createdAt: document.createdAt,
      modifiedAt: document.modifiedAt,
    }),
  );
  const { blob, entries } = await writePackage({
    document: json,
    meta,
    thumbnail,
    resources: document.resources.map((r) => ({ sha256: r.sha256, data: bytes.get(r.sha256) })),
    deflate: 'native',
  });
  const file = resolve(out, name);
  writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  const documentEntry = entries.find((e) => e.name === 'document.json');
  return {
    file,
    bytes: blob.size,
    entries: entries.length,
    documentJson: documentEntry.size,
    documentDeflated: documentEntry.compressed,
  };
}

const flat = JSON.parse(readFileSync(resolve(sdk, 'fixtures/v6/valid/leaflet-a5.json'), 'utf8'));
const bold = readFileSync(resolve(studio, 'packages/studio-editor/assets/fonts/dejavu-sans-700.ttf'));
const targets = mixedSizes(20, 50_000_000);
const { images, logo, thumbnail } = await drawImages(targets);
writeFileSync(resolve(out, 'page1-photo.jpg'), images[0]);
const main = buildDocument(flat, images, logo, bold);
const report = { photos: images.map((b) => b.length), photoBytes: images.reduce((s, b) => s + b.length, 0) };
report.package20 = await write('package-20p.mbs', main.document, main.bytes, thumbnail);
// 977 more resources of 1 KiB of seeded bytes each: four fixed entries + 23 + 977 = 1,004 entries.
let state = 7;
const extra = Array.from({ length: 1004 - 4 - 23 }, () =>
  Buffer.from(Array.from({ length: 1024 }, () => ((state = (state * 1103515245 + 12345) % 2147483648) >>> 16) & 0xff)),
);
const stress = buildDocument(flat, images, logo, bold, extra);
report.package1004 = await write('package-1004.mbs', stress.document, stress.bytes, thumbnail);
writeFileSync(resolve(out, 'document-20p.json'), JSON.stringify(main.document));
console.log(JSON.stringify(report, null, 2));
