// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Writes a `.mbs` package as P19 of schema/studio-package.md says, as one `Blob` made of small header buffers and the
 * entries' bytes. A resource is a `Blob` too: a slice of the package it was opened from (a `File` on disk, or a blob
 * kept in IndexedDB), so a save copies unchanged entries without reading them into JavaScript and without inflating
 * anything. Only `document.json` and `meta.json` are new bytes; they are deflated with `CompressionStream` (or a deflater passed in),
 * and stored when deflate would beat P10's ratio of 100.
 */
import { crc32 } from './crc32.ts';

export interface ResourceInput {
  sha256: string;
  /** The resource's bytes, as a Blob (a slice of a file, or an IndexedDB blob) or bytes in memory. */
  data: Blob | Uint8Array;
  /** The CRC-32, when known from the package it comes from; otherwise the writer reads the bytes to compute it. */
  crc?: number;
}

export interface WriteInput {
  document: Uint8Array;
  meta: Uint8Array;
  thumbnail?: Uint8Array;
  resources: ResourceInput[];
  /** `native`: CompressionStream('deflate-raw'); a function: another deflater (fflate's deflateSync in the bench). */
  deflate?: 'native' | 'none' | ((data: Uint8Array) => Uint8Array);
  /** DOS date and time for every entry (P19 asks for none in particular). */
  modified?: Date;
}

export interface WrittenEntry {
  name: string;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  localOffset: number;
  dataStart: number;
}

const encoder = new TextEncoder();
export const MIMETYPE_BYTES = encoder.encode('application/vnd.makersbrain.studio+zip');
/** Regular file, rw-r--r--, as mb-studio-sdk's fixture writer marks entries. */
const REGULAR_FILE = (0o100644 << 16) >>> 0;
const MADE_BY_UNIX = (3 << 8) | 20;

async function deflateNative(data: Uint8Array) {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function dosTime(date: Date) {
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  return { time, day };
}

/** CRC-32 of a Blob, read in 4 MiB parts. */
export async function blobCrc32(blob: Blob) {
  let crc = 0;
  const part = 4 * 1024 * 1024;
  for (let at = 0; at < blob.size; at += part)
    crc = crc32(new Uint8Array(await blob.slice(at, at + part).arrayBuffer()), crc);
  return crc;
}

export async function writePackage(input: WriteInput) {
  const { time, day } = dosTime(input.modified ?? new Date(Date.UTC(2026, 11, 26, 12)));
  const parts: (Blob | Uint8Array)[] = [];
  const central: Uint8Array[] = [];
  const entries: WrittenEntry[] = [];
  let offset = 0;
  const add = (name: string, method: number, crc: number, size: number, data: Blob | Uint8Array) => {
    const nameBytes = encoder.encode(name);
    const compressed = data instanceof Blob ? data.size : data.length;
    const local = new Uint8Array(30 + nameBytes.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, method === 8 ? 20 : 10, true);
    l.setUint16(6, 0, true);
    l.setUint16(8, method, true);
    l.setUint16(10, time, true);
    l.setUint16(12, day, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, compressed, true);
    l.setUint32(22, size, true);
    l.setUint16(26, nameBytes.length, true);
    l.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    const header = new Uint8Array(46 + nameBytes.length);
    const c = new DataView(header.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, MADE_BY_UNIX, true);
    c.setUint16(6, method === 8 ? 20 : 10, true);
    c.setUint16(8, 0, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, day, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, compressed, true);
    c.setUint32(24, size, true);
    c.setUint16(28, nameBytes.length, true);
    c.setUint32(38, REGULAR_FILE, true);
    c.setUint32(42, offset, true);
    header.set(nameBytes, 46);
    entries.push({ name, method, crc, compressed, size, localOffset: offset, dataStart: offset + local.length });
    parts.push(local, data);
    central.push(header);
    offset += local.length + compressed;
  };
  const text = async (name: string, data: Uint8Array) => {
    const crc = crc32(data);
    if (input.deflate === 'none') return add(name, 0, crc, data.length, data);
    const deflated = typeof input.deflate === 'function' ? input.deflate(data) : await deflateNative(data);
    // P19: store when deflate would make the entry more than 100 times smaller than its data.
    if (data.length > 100 * deflated.length || deflated.length >= data.length) add(name, 0, crc, data.length, data);
    else add(name, 8, crc, data.length, deflated);
  };
  add('mimetype', 0, crc32(MIMETYPE_BYTES), MIMETYPE_BYTES.length, MIMETYPE_BYTES);
  await text('document.json', input.document);
  await text('meta.json', input.meta);
  if (input.thumbnail) add('thumbnail.png', 0, crc32(input.thumbnail), input.thumbnail.length, input.thumbnail);
  const resources = [...input.resources].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  for (const resource of resources) {
    const size = resource.data instanceof Blob ? resource.data.size : resource.data.length;
    const crc = resource.crc ?? (resource.data instanceof Blob ? await blobCrc32(resource.data) : crc32(resource.data));
    add('resources/' + resource.sha256, 0, crc, size, resource.data);
  }
  const directoryOffset = offset;
  const directorySize = central.reduce((sum, header) => sum + header.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, directoryOffset, true);
  const blob = new Blob([...parts, ...central, end] as BlobPart[], { type: 'application/vnd.makersbrain.studio+zip' });
  return { blob, entries, directoryOffset };
}
