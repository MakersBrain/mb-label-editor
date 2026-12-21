// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  addElement,
  addFont,
  addResource,
  encodeQr,
  fontMimeType,
  importAsset,
  importFont,
  insertPlacement,
  isStudioFileName,
  sha256,
  toSdkDocument,
  uuid,
  type EditorStore,
  type LabelDocument,
  type LabelElement,
  type Point,
  type Resource,
  type ResourceOrigin,
} from '@makersbrain/studio-editor';
import { DriveError } from './google.js';
import { invalid, type StorageFile } from './storage.js';
import { libraryText as tr } from '../../locale.js';
import { requireConfirmation, type Category } from './folders.js';

export const labelLimit = 8 * 1024 * 1024;
export const linkLimit = 8192;
const svgLimit = 2 * 1024 * 1024;
const binaryLimit = 16 * 1024 * 1024;
const tooLarge = () => new DriveError(tr('Choose a smaller file.', 'Choisissez un fichier plus petit.'));
const unsupported = () =>
  new DriveError(tr('Unsupported or invalid asset.', 'Ressource invalide ou non prise en charge.'));
export type Asset = {
  file: File;
  kind: Category;
  digest: string;
  width?: number;
  height?: number;
  link?: { title: string; url: string };
  font?: { family: string; weight: number; style: 'normal' | 'italic' };
  /** The Drive file's asset key, recorded on the inserted resource. */
  origin?: ResourceOrigin;
};
export function kindOf(file: Pick<StorageFile, 'name' | 'mimeType' | 'appProperties'>): Category | undefined {
  if (typeof file.mimeType !== 'string' || file.mimeType.startsWith('application/vnd.google-apps.')) return;
  const hint = file.appProperties?.mbKind;
  if (file.mimeType === 'image/svg+xml' || /\.svg$/i.test(file.name)) return hint === 'logos' ? 'logos' : 'icons';
  if (/^image\/(png|jpeg)$/.test(file.mimeType) || /\.(jpe?g|png)$/i.test(file.name))
    return hint === 'logos' || hint === 'icons' || hint === 'photos'
      ? hint
      : file.mimeType === 'image/jpeg'
        ? 'photos'
        : 'logos';
  if (file.mimeType.startsWith('font/') || /\.(ttf|otf|woff2?|ttc)$/i.test(file.name)) return 'fonts';
  if (/\.mb-link\.json$/i.test(file.name)) return 'links';
  if (isStudioFileName(file.name)) return hint === 'templates' ? 'templates' : 'labels';
}
export function byteLimit(file: StorageFile) {
  const kind = kindOf(file);
  if (kind === 'links') return linkLimit;
  if (kind === 'labels' || kind === 'templates') return labelLimit;
  return file.mimeType === 'image/svg+xml' || /\.svg$/i.test(file.name) ? svgLimit : binaryLimit;
}
export function linkFile(title: string, url: string) {
  return new File(
    [JSON.stringify({ version: 1, title: title.trim(), url: url.trim() })],
    title.trim().replace(/[/\\]/g, '-') + '.mb-link.json',
    { type: 'application/json' },
  );
}
export function parseLink(text: string) {
  const data = JSON.parse(text);
  if (
    !data ||
    data.version !== 1 ||
    typeof data.title !== 'string' ||
    !data.title.trim() ||
    data.title.length > 128 ||
    typeof data.url !== 'string' ||
    !/^https?:\/\//i.test(data.url) ||
    /[\s\\]/.test(data.url)
  )
    throw unsupported();
  const url = new URL(data.url);
  if (url.username || url.password) throw unsupported();
  return { title: String(data.title), url: String(data.url) };
}
function dimensions(width: number, height: number) {
  if (!width || !height || width * height > 24_000_000) throw tooLarge();
}
function rasterType(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (
    data.length >= 24 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(12) === 0x49484452
  ) {
    dimensions(view.getUint32(16), view.getUint32(20));
    return 'image/png';
  }
  if (data[0] !== 255 || data[1] !== 216) throw unsupported();
  let i = 2;
  while (i + 9 < data.length && data[i] === 255) {
    if (data[i + 1] === 255) {
      i++;
      continue;
    }
    const marker = data[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      dimensions(view.getUint16(i + 5), view.getUint16(i + 7));
      return 'image/jpeg';
    }
    const length = view.getUint16(i + 2);
    if (length < 2 || marker === 0xda) break;
    i += length + 2;
  }
  throw unsupported();
}
// Parse detached XML and allow only static artwork. Previews always use an image element.
export function checkSvg(text: string) {
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)) throw unsupported();
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.documentElement.localName !== 'svg' || doc.querySelector('parsererror')) throw unsupported();
  const nodes = doc.getElementsByTagName('*');
  if (nodes.length > 50000) throw tooLarge();
  for (const element of nodes) {
    if (
      element.namespaceURI !== 'http://www.w3.org/2000/svg' ||
      !/^(svg|defs|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|title|desc|clipPath|mask|pattern|linearGradient|radialGradient|stop|symbol|use|textPath)$/.test(
        element.localName,
      )
    )
      throw unsupported();
    for (const attr of element.attributes) {
      if (
        /^(on|src$|base$)/i.test(attr.localName) ||
        (attr.localName === 'href' && !/^#[\w:.-]+$/.test(attr.value)) ||
        /url\s*\(|@import|\\|\/\*/i.test(attr.value.replace(/url\(#[\w:.-]+\)/gi, ''))
      )
        throw unsupported();
    }
  }
}

async function imageSize(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    dimensions(image.naturalWidth, image.naturalHeight);
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function validateAsset(input: File, metadata?: StorageFile): Promise<Asset> {
  const kind = kindOf({ name: input.name, mimeType: input.type, appProperties: metadata?.appProperties });
  if (!kind || kind === 'labels' || kind === 'templates' || !input.size) throw unsupported();
  if (input.size > byteLimit({ id: 'local', version: '0', name: input.name, mimeType: input.type })) throw tooLarge();
  const buffer = await input.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const digest = await sha256(buffer);
  if (metadata?.sha256Checksum && digest !== metadata.sha256Checksum) throw invalid();
  const typed = (type: string) => (input.type === type ? input : new File([buffer], input.name, { type }));
  if (kind === 'links') return { file: typed('application/json'), digest, kind, link: parseLink(await input.text()) };
  if (kind === 'fonts') {
    const mime = fontMimeType(bytes);
    if (!mime) throw unsupported();
    await new FontFace('mb-check', buffer).load();
    const props = metadata?.appProperties;
    const family = (props?.mbFamily || input.name.replace(/\.[^.]+$/, '')).trim().slice(0, 80);
    const weight = Number(props?.mbWeight ?? 400);
    if (!family || !Number.isInteger(weight) || weight < 1 || weight > 1000) throw unsupported();
    return {
      file: typed(mime),
      digest,
      kind,
      font: { family, weight, style: props?.mbStyle === 'italic' ? 'italic' : 'normal' },
    };
  }
  const svg = input.type === 'image/svg+xml' || /\.svg$/i.test(input.name);
  if (svg) checkSvg(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  const file = typed(svg ? 'image/svg+xml' : rasterType(bytes));
  return { file, kind, digest, ...(await imageSize(file)) };
}
export function resourceFile(resource: Resource) {
  const bytes = Uint8Array.from(atob(resource.data), (char) => char.charCodeAt(0));
  return new File([bytes], resource.name, { type: resource.mimeType });
}
export async function checkEmbedded(document: LabelDocument) {
  for (const resource of [...document.resources, ...document.fonts]) {
    const asset = await validateAsset(resourceFile(resource));
    if (resource.sha256 !== asset.digest || asset.link) throw invalid();
  }
}
function fits(document: LabelDocument) {
  return new Blob([JSON.stringify(toSdkDocument(document), null, 2), '\n']).size <= labelLimit;
}
async function smaller(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(0.75, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * ratio)),
      Math.max(1, Math.round(bitmap.height * ratio)),
    );
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return new File([await canvas.convertToBlob({ type: file.type })], file.name, { type: file.type });
  } finally {
    bitmap.close();
  }
}
export async function placeAsset(
  editor: EditorStore,
  asset: Asset,
  signal: AbortSignal,
  at?: Point,
  asText = false,
): Promise<void> {
  const doc = editor.document;
  const { media } = doc;
  const name = asset.link?.title ?? asset.file.name;
  const role = asset.kind;
  let resource: Resource | undefined;
  const base = (type: 'text' | 'qr' | 'svg' | 'image', ratio: number) => {
    const width = Math.min(30, media.width * 0.8, media.height * 0.8 * ratio);
    const height = width / ratio;
    const pos = at
      ? {
          x: Math.max(0, Math.min(media.width - width, at.x - width / 2)),
          y: Math.max(0, Math.min(media.height - height, at.y - height / 2)),
        }
      : insertPlacement(
          doc.elements,
          type,
          { width, height },
          { x: 0, y: 0, width: media.width, height: media.height },
          editor.view.gridSize,
        );
    return {
      id: uuid(),
      name,
      transform: { ...pos, width, height, rotation: 0 },
      visible: true,
      locked: false,
      zIndex: doc.elements.length,
    };
  };
  let element: LabelElement | undefined;
  let command;
  const origin = asset.origin ? { origin: asset.origin } : {};
  if (asset.font) command = addFont({ ...(await importFont(asset.file, asset.font)), ...origin });
  else {
    if (asset.link) {
      const value = asset.link.url;
      if (asText)
        element = {
          ...base('text', 4),
          type: 'text',
          text: value,
          fontFamily: 'sans-serif',
          fontWeight: 400,
          fontSize: 3,
          horizontalAlign: 'left',
          verticalAlign: 'middle',
          overflow: 'shrink-to-fit',
        };
      else {
        const qr = base('qr', 1);
        if (encodeQr(value, 'M').size + 8 > (qr.transform.width * media.dpi) / 25.4)
          throw new DriveError(tr('QR code is too dense for this label.', 'Code QR trop dense pour cette étiquette.'));
        element = { ...qr, type: 'qr', value, errorCorrection: 'M', quietZone: 4, fitToBox: true };
      }
    } else {
      resource = {
        ...(await importAsset(asset.file, undefined, media.dpi, { preserveSvg: true })).resource,
        ...origin,
      };
      const svg = resource.mimeType === 'image/svg+xml';
      const props = { ...base(svg ? 'svg' : 'image', asset.width! / asset.height!), resourceId: resource.id };
      element = svg
        ? { ...props, type: 'svg' }
        : {
            ...props,
            type: 'image',
            fit: 'contain',
            dither: { algorithm: role === 'photos' ? 'floyd-steinberg' : 'bayer', threshold: 128 },
          };
    }
    const insert = addElement(element);
    const include = resource && addResource(resource);
    command = {
      label: 'Insert Drive asset',
      apply: (document: LabelDocument) => insert.apply(include ? include.apply(document) : document),
    };
  }
  signal.throwIfAborted();
  if (editor.document !== doc) throw invalid();
  if (!fits(command.apply(doc))) {
    if (!['image/jpeg', 'image/png'].includes(asset.file.type) || asset.file.size < 256 * 1024) throw tooLarge();
    requireConfirmation(
      tr(
        'The label exceeds 8 MiB. Insert a smaller local copy?',
        'L’étiquette dépasse 8 Mio. Insérer une copie locale réduite ?',
      ),
    );
    const reduced = await smaller(asset.file);
    if (reduced.size >= asset.file.size || editor.document !== doc) throw tooLarge();
    return placeAsset(editor, { ...asset, file: reduced }, signal, at, asText);
  }
  editor.execute(command);
  if (element) editor.select([element.id]);
}
