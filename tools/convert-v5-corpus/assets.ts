// SPDX-License-Identifier: AGPL-3.0-or-later
// Resource bytes for the corpus, built here so that every run writes the same bytes on every machine:
// PNGs with stored (uncompressed) deflate blocks, so no zlib version can change them, a small SVG and
// the synthetic test font of mb-studio-sdk (crates/mb-studio-render/tests/v5_render.rs, DEMO_FONT), which
// has one glyph, "A".
import { createHash } from 'node:crypto';
import type { FontResource, Resource, ResourceOrigin } from '../../packages/studio-editor/src/model/model.js';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
const u32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
function chunk(type: string, data: number[]): number[] {
  const body = [...new TextEncoder().encode(type), ...data];
  return [...u32(data.length), ...body, ...u32(crc32(Uint8Array.from(body)))];
}
/** A zlib stream of stored blocks: deterministic, and readable by every inflater. */
function stored(raw: Uint8Array): number[] {
  const out = [0x78, 0x01];
  let offset = 0;
  do {
    const block = raw.subarray(offset, offset + 65535);
    offset += block.length;
    const length = block.length;
    out.push(offset >= raw.length ? 1 : 0, length & 0xff, length >>> 8, ~length & 0xff, (~length >>> 8) & 0xff);
    for (const byte of block) out.push(byte);
  } while (offset < raw.length);
  out.push(...u32(adler32(raw)));
  return out;
}
/** An 8-bit greyscale PNG whose grey level is `shade(x, y)`. */
export function greyPng(width: number, height: number, shade: (x: number, y: number) => number): Uint8Array {
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(shade(x, y))));
  }
  const header = [...u32(width), ...u32(height), 8, 0, 0, 0, 0];
  return Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk('IHDR', header),
    ...chunk('IDAT', stored(raw)),
    ...chunk('IEND', []),
  ]);
}
/** A horizontal ramp from black to white with a darker band, so each dither leaves its own dots. */
export const rampPng = (width: number, height: number) =>
  greyPng(width, height, (x, y) => (255 * x) / Math.max(1, width - 1) - (y % 4 === 0 ? 48 : 0));

export const DEMO_FONT_BASE64 =
  'AAEAAAAHAEAAAgAwY21hcAAJAHYAAAEAAAAALGdseWbxy2aYAAABNAAAAFxoZWFk8jXd+AAAAHwAAAA2aGhlYQZhAMoAAAC0AAAAJGhtdHgEdABqAAAA+AAAAAhsb2NhAC4AFAAAASwAAAAGbWF4cAAFAAsAAADYAAAAIAABAAAAAQAA9ZwpRF8PPPUAAgPoAAAAALSS9AAAAAAA3C+mXAAGAAACWAK8AAAAAwACAAAAAAAAAAEAAAQA/nAAAAJYAAb//wJYAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAsAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAACWABkAhwABgAAAAEAAAADAAAADAAEACAAAAAEAAQAAQAAAEH//wAAAEH////AAAEAAAAAAAAAFAAuAAAAAgBkAAACWAK8AAMABwAAMxEhESUhESFkAfT+NAGk/lwCvP1EKAJsAAIABgAAAh0CkAACAAoAABMzAwETMxMjJyMHrcRj/vjaYN1ZPu9CAQsBQP21ApD9cMjIAA==';

export const svgBytes = (body: string, width = 20, height = 10) =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  );

export function resource(
  id: string,
  name: string,
  mimeType: string,
  bytes: Uint8Array,
  origin?: ResourceOrigin,
): Resource {
  return {
    id,
    name,
    mimeType,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    data: Buffer.from(bytes).toString('base64'),
    ...(origin ? { origin } : {}),
  };
}
export function demoFont(
  id: string,
  family: string,
  weight: number,
  style: 'normal' | 'italic',
  origin?: ResourceOrigin,
): FontResource {
  // Keys in the order the editor reads a font back (editor-metadata.ts:395-398), so a second save is identical.
  return {
    ...resource(id, `${family} ${weight} ${style}.ttf`, 'font/ttf', Buffer.from(DEMO_FONT_BASE64, 'base64')),
    family,
    weight,
    style,
    ...(origin ? { origin } : {}),
  };
}
