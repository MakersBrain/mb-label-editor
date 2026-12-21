// SPDX-License-Identifier: AGPL-3.0-or-later
import { SaxesParser } from 'saxes';
import { encodeBarcode } from '../core/codes/encoders.js';
import { sha256 } from './files.js';
import {
  uuid,
  type BarcodeElement,
  type FontResource,
  type PathCommand,
  type QrElement,
  type Resource,
} from '../model/model.js';
import type { PrinterSdk } from '../engine/sdk-types.js';
const base64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
};
const bytes = (buffer: ArrayBuffer) => new Uint8Array(buffer.slice(0));
const nativeImageTypes = ['image/png', 'image/jpeg', 'image/svg+xml'];
export type ImportedSvgElement =
  | Pick<QrElement, 'type' | 'value' | 'errorCorrection' | 'quietZone' | 'fitToBox'>
  | Pick<BarcodeElement, 'type' | 'value' | 'symbology' | 'showText'>
  | { type: 'path'; commands: PathCommand[] };
/** Decodes any format the browser understands and re-encodes it as PNG, optionally as a 1-bit halftone. */
async function toPng(data: Uint8Array, mimeType: string, halftone: boolean): Promise<Uint8Array> {
  if (typeof createImageBitmap !== 'function') throw new Error(`Unsupported asset type: ${mimeType}`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([data.slice().buffer as ArrayBuffer], { type: mimeType }));
  } catch {
    throw new Error(`Unsupported asset type: ${mimeType}`);
  }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  if (halftone) {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    context.putImageData(ditherImage(image), 0, 0);
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
/** Floyd-Steinberg dithering, so one-bit thermal rendering keeps detail instead of collapsing to black. */
export function ditherImage(image: ImageData): ImageData {
  const { width, height, data } = image;
  const gray = new Float32Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const alpha = data[index * 4 + 3] / 255;
    const luma = 0.299 * data[index * 4] + 0.587 * data[index * 4 + 1] + 0.114 * data[index * 4 + 2];
    gray[index] = luma * alpha + 255 * (1 - alpha);
  }
  const spread = (x: number, y: number, error: number, factor: number) => {
    if (x < 0 || x >= width || y >= height) return;
    gray[y * width + x] += error * factor;
  };
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const value = gray[index] < 128 ? 0 : 255;
      const error = gray[index] - value;
      gray[index] = value;
      spread(x + 1, y, error, 7 / 16);
      spread(x - 1, y + 1, error, 3 / 16);
      spread(x, y + 1, error, 5 / 16);
      spread(x + 1, y + 1, error, 1 / 16);
    }
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = data[index * 4 + 1] = data[index * 4 + 2] = gray[index];
    data[index * 4 + 3] = 255;
  }
  return image;
}
export async function importAsset(
  file: File,
  sdk?: PrinterSdk,
  dpi = 300,
  options?: { halftone?: boolean; preserveSvg?: boolean },
): Promise<{
  resource: Resource;
  widthMm?: number;
  heightMm?: number;
  editablePath?: PathCommand[];
  editableElement?: ImportedSvgElement;
}> {
  let data: Uint8Array = bytes(await file.arrayBuffer());
  let mimeType = file.type || mimeFromName(file.name);
  let name = file.name;
  let widthMm: number | undefined;
  let heightMm: number | undefined;
  let editablePath: PathCommand[] | undefined;
  let editableElement: ImportedSvgElement | undefined;
  if (mimeType === 'application/pdf') {
    if (!sdk) throw new Error('Offline PDF import requires the installed printer SDK.');
    const page = await sdk.importFirstPdfPage(data, dpi);
    data = page.data;
    mimeType = page.mimeType;
    widthMm = page.widthMm;
    heightMm = page.heightMm;
  }
  if (mimeType === 'image/svg+xml') {
    const source = new TextDecoder().decode(data);
    if (/(?:href|src)\s*=\s*["'](?:https?:|\/\/)/i.test(source) || /<script\b/i.test(source))
      throw new Error('SVG must not contain scripts or external resources.');
    if (!options?.preserveSvg) editableElement = importedSvgElementFromSvg(source);
    if (editableElement?.type === 'path') editablePath = editableElement.commands;
  }
  if (!mimeType.startsWith('image/')) throw new Error(`Unsupported asset type: ${mimeType}`);
  const halftone = !!options?.halftone && mimeType !== 'image/svg+xml';
  if (halftone || !nativeImageTypes.includes(mimeType)) {
    data = await toPng(data, mimeType, halftone);
    mimeType = 'image/png';
  }
  if (mimeType === 'image/png') name = name.replace(/\.[^.]+$/, '.png');
  const digest = await sha256(new Uint8Array(data).buffer);
  return {
    resource: { id: uuid(), name, mimeType, sha256: digest, data: base64(data) },
    widthMm,
    heightMm,
    ...(editablePath ? { editablePath } : {}),
    ...(editableElement ? { editableElement } : {}),
  };
}

/** Parses the editable subset of SVG paths into normalized document-local commands. */
export function parseSvgPathData(source: string): PathCommand[] {
  const tokens = source.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const commands: { kind: PathCommand['kind']; values: number[] }[] = [];
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 };
  let index = 0;
  let command = '';
  let current = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  const coordinates: number[] = [];
  while (index < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[index])) command = tokens[index++];
    const upper = command.toUpperCase();
    const count = arity[upper];
    if (count === undefined) throw new Error(`Unsupported SVG path command: ${command}`);
    if (upper === 'Z') {
      commands.push({ kind: 'Z', values: [] });
      current = { ...start };
      command = '';
      continue;
    }
    if (index + count > tokens.length || tokens.slice(index, index + count).some((token) => /^[a-zA-Z]$/.test(token)))
      throw new Error('Invalid SVG path data.');
    const raw = tokens.slice(index, index + count).map(Number);
    index += count;
    const relative = command === command.toLowerCase();
    const point = (x: number, y: number) => ({ x: relative ? current.x + x : x, y: relative ? current.y + y : y });
    if (upper === 'M' || upper === 'L') {
      const next = point(raw[0], raw[1]);
      commands.push({ kind: upper as 'M' | 'L', values: [next.x, next.y] });
      current = next;
      coordinates.push(next.x, next.y);
      if (upper === 'M') start = next;
      command = relative ? 'l' : 'L';
    } else if (upper === 'H') {
      const next = { x: relative ? current.x + raw[0] : raw[0], y: current.y };
      commands.push({ kind: 'L', values: [next.x, next.y] });
      current = next;
      coordinates.push(next.x, next.y);
    } else if (upper === 'V') {
      const next = { x: current.x, y: relative ? current.y + raw[0] : raw[0] };
      commands.push({ kind: 'L', values: [next.x, next.y] });
      current = next;
      coordinates.push(next.x, next.y);
    } else if (upper === 'C' || upper === 'Q') {
      const values = raw.slice();
      for (let offset = 0; offset < values.length; offset += 2) {
        const next = point(values[offset], values[offset + 1]);
        values[offset] = next.x;
        values[offset + 1] = next.y;
        coordinates.push(next.x, next.y);
        if (offset === values.length - 2) current = next;
      }
      commands.push({ kind: upper as 'C' | 'Q', values });
    }
  }
  if (!commands.length || coordinates.length < 2) throw new Error('SVG path contains no drawable commands.');
  const xs = coordinates.filter((_, offset) => offset % 2 === 0);
  const ys = coordinates.filter((_, offset) => offset % 2 === 1);
  const minX = Math.min(...xs),
    minY = Math.min(...ys),
    width = Math.max(1e-9, Math.max(...xs) - minX),
    height = Math.max(1e-9, Math.max(...ys) - minY);
  return commands.map((item) => ({
    kind: item.kind,
    values: item.values.map(
      (value, offset) =>
        Math.round(((offset % 2 ? value - minY : value - minX) / (offset % 2 ? height : width)) * 100000) / 100000,
    ) as never,
  })) as PathCommand[];
}

interface SvgNode {
  name: string;
  attributes: Record<string, string>;
  children: SvgNode[];
  text: string;
}

function hasOnlyAttributes(node: SvgNode, allowed: string[]) {
  return Object.keys(node.attributes).every((key) => allowed.includes(key));
}

/** Recognize only one complete graphic. XML parsing decodes attribute entities exactly once. */
function singleGraphic(source: string): SvgNode | undefined {
  const parser = new SaxesParser();
  const stack: SvgNode[] = [];
  let root: SvgNode | undefined;
  let count = 0;
  parser.on('doctype', () => {
    throw new Error('Unsupported SVG document type');
  });
  parser.on('opentag', ({ name, attributes }) => {
    // At most svg, empty defs, outer group, code group, path and human-readable text.
    if (++count > 6) throw new Error('Composite artwork');
    const node: SvgNode = { name, attributes, children: [], text: '' };
    if (stack.length) stack[stack.length - 1].children.push(node);
    else root = node;
    stack.push(node);
  });
  parser.on('closetag', () => stack.pop());
  function append(text: string) {
    if (stack.length) stack[stack.length - 1].text += text;
  }
  parser.on('text', append);
  parser.on('cdata', append);
  try {
    parser.write(source).close();
  } catch {
    return undefined;
  }
  if (
    root?.name !== 'svg' ||
    !hasOnlyAttributes(root, ['xmlns', 'xmlns:xlink', 'width', 'height', 'viewBox', 'id', 'version'])
  )
    return undefined;
  const items = root.children.filter((node) => node.name !== 'defs' || node.children.length);
  if (items.length !== 1) return undefined;
  const item = items[0];
  if (item.name === 'g' && !Object.keys(item.attributes).length && item.children.length === 1) return item.children[0];
  return item;
}

function plainPath(node: SvgNode): PathCommand[] | undefined {
  if (node.name !== 'path' || node.children.length || !node.attributes.d) return undefined;
  if (!hasOnlyAttributes(node, ['d', 'id'])) return undefined;
  try {
    return parseSvgPathData(node.attributes.d);
  } catch {
    return undefined;
  }
}

export function editablePathFromSvg(source: string): PathCommand[] | undefined {
  const node = singleGraphic(source);
  return node && plainPath(node);
}

export function importedSvgElementFromSvg(source: string): ImportedSvgElement | undefined {
  const node = singleGraphic(source);
  if (!node) return undefined;
  const commands = plainPath(node);
  if (commands) return { type: 'path', commands };
  if (node.name !== 'g') return undefined;
  const { attributes, children } = node;
  const [path, label] = children;
  if (path?.name !== 'path' || !path.attributes.d || path.children.length) return undefined;
  if (!hasOnlyAttributes(path, ['d', 'id', 'fill']) || (path.attributes.fill && path.attributes.fill !== 'black'))
    return undefined;
  if (
    Object.keys(attributes).some((key) => !key.startsWith('data-mb') && !['id', 'opacity', 'transform'].includes(key))
  )
    return undefined;
  if (attributes.transform && !/^rotate\(0(?:\s+[-\d.]+\s+[-\d.]+)?\)$/.test(attributes.transform)) return undefined;
  if (attributes.opacity && attributes.opacity !== '1') return undefined;
  const value = attributes['data-mb-data'];
  if (!value) return undefined;
  if (attributes['data-mb'] === 'qr' && children.length === 1) {
    const errorCorrection = attributes['data-mb-error-correction'];
    if (errorCorrection === 'L' || errorCorrection === 'M' || errorCorrection === 'Q' || errorCorrection === 'H') {
      const quietZone = Number(attributes['data-mb-quiet-zone']);
      return {
        type: 'qr',
        value,
        errorCorrection,
        ...(Number.isInteger(quietZone) && quietZone >= 0 && quietZone <= 16 ? { quietZone } : {}),
        ...(attributes['data-mb-fit-to-box'] === 'true' ? { fitToBox: true } : {}),
      };
    }
  }
  if (attributes['data-mb'] === 'barcode') {
    const symbology = attributes['data-mb-symbology'];
    const showText = attributes['data-mb-human-readable'] === 'true';
    if (children.length !== (showText ? 2 : 1)) return undefined;
    if (symbology === 'code128' || symbology === 'ean13' || symbology === 'upca' || symbology === 'code39') {
      try {
        const encoded = encodeBarcode(value, symbology);
        if (showText && (label.name !== 'text' || label.children.length || label.text !== encoded.text))
          return undefined;
        return { type: 'barcode', value, symbology, showText };
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
const fontTypes = ['font/woff', 'font/woff2', 'font/ttf', 'font/otf', 'font/collection', 'application/font-sfnt'];
/** Catalogues commonly serve font files as `application/octet-stream`, so fall back to the name and then to the sfnt signature. */
export function fontMimeType(data: Uint8Array, name = '', declared = ''): string | undefined {
  if (fontTypes.includes(declared)) return declared;
  const named = mimeFromName(name);
  if (fontTypes.includes(named)) return named;
  const tag = String.fromCharCode(...data.subarray(0, 4));
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'OTTO') return 'font/otf';
  if (tag === 'ttcf') return 'font/collection';
  if (tag === 'true' || tag === '\u0000\u0001\u0000\u0000') return 'font/ttf';
  return undefined;
}
export async function importFont(
  file: File,
  details?: { family?: string; weight?: number; style?: 'normal' | 'italic' },
): Promise<FontResource> {
  const data = bytes(await file.arrayBuffer());
  const mimeType = fontMimeType(data, file.name, file.type);
  if (!mimeType) throw new Error(`Unsupported font type: ${file.type || mimeFromName(file.name)}`);
  return {
    id: uuid(),
    name: file.name,
    mimeType,
    sha256: await sha256(new Uint8Array(data).buffer),
    data: base64(data),
    family: details?.family ?? file.name.replace(/\.[^.]+$/, ''),
    weight: details?.weight ?? 400,
    style: details?.style ?? 'normal',
  };
}
const mimeFromName = (name: string) => {
  const extension = name.split('.').pop()?.toLowerCase();
  return (
    (
      {
        svg: 'image/svg+xml',
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        pdf: 'application/pdf',
        woff: 'font/woff',
        woff2: 'font/woff2',
        ttf: 'font/ttf',
        otf: 'font/otf',
        ttc: 'font/collection',
      } as Record<string, string>
    )[extension ?? ''] ?? 'application/octet-stream'
  );
};
