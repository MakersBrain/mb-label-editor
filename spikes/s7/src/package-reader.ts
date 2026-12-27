// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A lazy reader of the `.mbs` package, written to schema/studio-package.md of mb-studio-sdk (at the pin
 * .github/studio-sdk-ref) and checked against its reference reader's fixture tables (tools/conformance.mjs).
 *
 * It parses the end record, the central directory and the local headers itself, because the contract's rules are about
 * those bytes (P1 to P12) and no zip library exposes all of them. A library is only needed to inflate `document.json`:
 * `inflate: 'native'` uses the browser's `DecompressionStream('deflate-raw')`; `inflate-fflate.ts` passes fflate's
 * `Inflate` instead.
 *
 * Reads go through a `ByteSource` (`Blob.slice` or HTTP ranges) and never ask for the whole file: the tail with the
 * end record and the central directory, then the local headers (step 5), then `document.json`, then each resource
 * when a page needs it.
 */
import { crc32 } from './crc32.ts';
import type { ByteSource } from './source.ts';

export const MIMETYPE = 'application/vnd.makersbrain.studio+zip';
const MIMETYPE_BYTES = new TextEncoder().encode(MIMETYPE);
export const LIMITS = {
  package: 500_000_000,
  entries: 1_004,
  document: 16 * 1024 * 1024,
  resource: 50 * 1024 * 1024,
  total: 500_000_000,
  ratio: 100,
  meta: 64 * 1024,
  thumbnail: 512 * 1024,
  thumbnailSide: 1_024,
};
/** The reference reader's `Code` order, which sorts notices with the same item. */
const NOTICE_ORDER = [
  'package.unknown_entry',
  'package.unreferenced_resource',
  'package.meta_ignored',
  'package.thumbnail_ignored',
];

export interface Details {
  item?: number;
  field?: 'resources';
}
export class PackageError extends Error {
  readonly code: string;
  readonly details?: Details;
  constructor(code: string, details?: Details) {
    super(code);
    this.code = code;
    this.details = details;
  }
  wire() {
    return { version: 1, code: this.code, ...(this.details ? { details: this.details } : {}) };
  }
}
export const refuse = (code: string, details?: Details) => new PackageError(code, details);

type Role = 'mimetype' | 'document' | 'meta' | 'thumbnail' | 'resource' | 'unknown';
export interface Entry {
  index: number;
  name: Uint8Array;
  role: Role;
  hash?: string;
  madeBy: number;
  flags: number;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  centralExtra: Uint8Array;
  diskStart: number;
  external: number;
  localOffset: number;
  /** Set once step 5 has checked this entry's local header. */
  localExtra?: Uint8Array;
  dataStart?: number;
  /** Where the entry ends: after its data, or after its data descriptor. */
  end?: number;
}

export interface OpenOptions {
  /** Bytes read from the end of the file first (default 64 KiB). */
  tail?: number;
  /** Bytes read from offset 0 in parallel with the tail, hoping to cover `document.json` (default 0). */
  head?: number;
  /**
   * `open`: step 5 of the reading order for every entry when the package is opened, as the contract orders it.
   * `on-read`: an entry's local header is checked when the entry is read, from one read of its whole span.
   * `parallel`: `open` checks nothing past step 4; the caller runs step 5 for the other entries (`checkLocalHeaders`)
   * while it reads `document.json` and the first page, then `checkTiling`, and reports the first refusal in the
   * contract's order (first-page.ts).
   */
  localHeaders?: 'open' | 'on-read' | 'parallel';
  inflate?: 'native' | Inflater;
  /** Ranges closer than this are read as one (default 0: only touching or overlapping ranges merge). */
  mergeGap?: number;
}

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);

function role(name: Uint8Array): { role: Role; hash?: string } {
  const text = name.length <= 80 ? ascii(name) : '';
  if (text === 'mimetype') return { role: 'mimetype' };
  if (text === 'document.json') return { role: 'document' };
  if (text === 'meta.json') return { role: 'meta' };
  if (text === 'thumbnail.png') return { role: 'thumbnail' };
  const match = /^resources\/([0-9a-f]{64})$/.exec(text);
  return match ? { role: 'resource', hash: match[1] } : { role: 'unknown' };
}

/** P6: empty, absolute, `\`, `:`, NUL or `..` anywhere. */
function unsafeName(name: Uint8Array) {
  if (name.length === 0 || name[0] === 0x2f) return true;
  for (let i = 0; i < name.length; i++) {
    const byte = name[i];
    if (byte === 0x5c || byte === 0x3a || byte === 0) return true;
    if (byte === 0x2e && name[i + 1] === 0x2e) return true;
  }
  return false;
}

/** P6: an Info-ZIP Unicode Path field (0x7075) whose name differs from the header name. */
function renames(extra: Uint8Array, name: Uint8Array) {
  let at = 0;
  while (at + 4 <= extra.length) {
    const id = u16(extra, at);
    const length = u16(extra, at + 2);
    if (at + 4 + length > extra.length) return false;
    if (id === 0x7075) {
      const data = extra.subarray(at + 4, at + 4 + length);
      if (data.length < 5 || !equal(data.subarray(5), name)) return true;
    }
    at += 4 + length;
  }
  return false;
}

const isSymlink = (e: Entry) => e.madeBy >> 8 === 3 && ((e.external >>> 16) & 0o170000) === 0o120000;
const COMPARED_FLAGS = 0x49;

/** Bytes already read, by offset, so that overlapping reads are served once. */
class Cache {
  chunks: { offset: number; bytes: Uint8Array }[] = [];
  get(offset: number, length: number) {
    for (const chunk of this.chunks)
      if (offset >= chunk.offset && offset + length <= chunk.offset + chunk.bytes.length)
        return chunk.bytes.subarray(offset - chunk.offset, offset - chunk.offset + length);
    return undefined;
  }
  put(offset: number, bytes: Uint8Array) {
    this.chunks.push({ offset, bytes });
  }
}

export class PackageReader {
  readonly entries: Entry[] = [];
  readonly cache = new Cache();
  directoryOffset = 0;
  document?: unknown;
  readonly source: ByteSource;
  readonly options: Required<OpenOptions>;
  private constructor(source: ByteSource, options: Required<OpenOptions>) {
    this.source = source;
    this.options = options;
  }

  /** Steps 1 to 5 of the reading order (step 5 only with `localHeaders: 'open'`). */
  static async open(source: ByteSource, options: OpenOptions = {}) {
    const reader = new PackageReader(source, {
      tail: 64 * 1024,
      head: 0,
      localHeaders: 'open',
      inflate: 'native',
      mergeGap: 0,
      ...options,
    });
    await reader.readDirectory();
    if (reader.options.localHeaders === 'open') await reader.checkLocalHeaders(reader.entries, true);
    return reader;
  }

  /** Reads ranges in parallel, merged when they touch (or lie within `mergeGap`), into the cache. */
  async prefetch(ranges: [number, number][]) {
    const wanted = ranges
      .filter(([offset, length]) => length > 0 && !this.cache.get(offset, length))
      .sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const [offset, length] of wanted) {
      const last = merged.at(-1);
      if (last && offset <= last[0] + last[1] + this.options.mergeGap)
        last[1] = Math.max(last[1], offset + length - last[0]);
      else merged.push([offset, length]);
    }
    await Promise.all(
      merged.map(async ([offset, length]) => this.cache.put(offset, await this.source.read(offset, length))),
    );
  }

  async bytes(offset: number, length: number) {
    const cached = this.cache.get(offset, length);
    if (cached) return cached;
    const bytes = await this.source.read(offset, length);
    this.cache.put(offset, bytes);
    return bytes;
  }

  private async readDirectory() {
    const size = this.source.size;
    // Step 1: the file.
    if (size > LIMITS.package) throw refuse('package.too_large');
    if (size < 22) throw refuse('package.malformed');
    // Step 2: the end record, searched from the end over at most 22 + 65,535 bytes.
    const search = Math.min(size, 22 + 0xffff);
    const tail = Math.min(size, Math.max(this.options.tail, 22));
    const head = Math.min(size, this.options.head);
    await this.prefetch(
      head > 0 && head < size - tail
        ? [
            [size - tail, tail],
            [0, head],
          ]
        : [[size - tail, tail]],
    );
    let buffer = await this.bytes(size - tail, tail);
    let bufferStart = size - tail;
    const find = () => {
      for (let at = size - 22; at >= Math.max(bufferStart, size - search); at--)
        if (u32(buffer, at - bufferStart) === 0x06054b50 && at + 22 + u16(buffer, at - bufferStart + 20) === size)
          return at;
      return -1;
    };
    let end = find();
    if (end < 0 && bufferStart > size - search) {
      bufferStart = size - search;
      buffer = await this.bytes(bufferStart, search);
      end = find();
    }
    if (end < 0) throw refuse('package.malformed');
    // The ZIP64 locator would be the 20 bytes before the end record.
    if (end >= 20 && end - 20 < bufferStart) {
      bufferStart = end - 20;
      buffer = await this.bytes(bufferStart, size - bufferStart);
    }
    const e = end - bufferStart;
    const [disk, directoryDisk, onDisk, total] = [
      u16(buffer, e + 4),
      u16(buffer, e + 6),
      u16(buffer, e + 8),
      u16(buffer, e + 10),
    ];
    const [directorySize, directoryOffset] = [u32(buffer, e + 12), u32(buffer, e + 16)];
    const locator = end >= 20 && u32(buffer, e - 20) === 0x07064b50;
    if (
      locator ||
      [disk, directoryDisk, onDisk, total].includes(0xffff) ||
      [directorySize, directoryOffset].includes(0xffffffff)
    )
      throw refuse('package.zip64');
    if (disk !== 0 || directoryDisk !== 0 || onDisk !== total) throw refuse('package.multiple_disks');
    if (total > LIMITS.entries) throw refuse('package.too_many_entries');
    if (directoryOffset + directorySize !== end) throw refuse('package.malformed');
    this.directoryOffset = directoryOffset;
    // Step 3: the central directory, read again only if the tail did not reach its start.
    const directory =
      directoryOffset >= bufferStart
        ? buffer.subarray(directoryOffset - bufferStart, end - bufferStart)
        : await this.bytes(directoryOffset, directorySize);
    let at = 0;
    for (let index = 0; index < total; index++) {
      if (at + 46 > directorySize || u32(directory, at) !== 0x02014b50) throw refuse('package.malformed');
      const [nameLength, extraLength, commentLength] = [
        u16(directory, at + 28),
        u16(directory, at + 30),
        u16(directory, at + 32),
      ];
      const next = at + 46 + nameLength + extraLength + commentLength;
      if (next > directorySize) throw refuse('package.malformed');
      const name = directory.slice(at + 46, at + 46 + nameLength);
      this.entries.push({
        index,
        name,
        ...role(name),
        madeBy: u16(directory, at + 4),
        flags: u16(directory, at + 8),
        method: u16(directory, at + 10),
        crc: u32(directory, at + 16),
        compressed: u32(directory, at + 20),
        size: u32(directory, at + 24),
        centralExtra: directory.slice(at + 46 + nameLength, at + 46 + nameLength + extraLength),
        diskStart: u16(directory, at + 34),
        external: u32(directory, at + 38),
        localOffset: u32(directory, at + 42),
      });
      at = next;
    }
    if (at !== directorySize) throw refuse('package.malformed');
    // Step 3, continued: each entry in order, the first failing check wins.
    const seen = new Set<string>();
    for (const entry of this.entries) {
      const item = { item: entry.index };
      if (entry.diskStart !== 0) throw refuse('package.multiple_disks', item);
      if ([entry.compressed, entry.size, entry.localOffset].includes(0xffffffff)) throw refuse('package.zip64', item);
      if (entry.flags & 0x41 || entry.method === 99) throw refuse('package.encrypted', item);
      if (entry.method !== 0 && entry.method !== 8) throw refuse('package.compression_method', item);
      if (unsafeName(entry.name) || renames(entry.centralExtra, entry.name)) throw refuse('package.unsafe_name', item);
      if (isSymlink(entry)) throw refuse('package.symlink', item);
      const key = entry.name.join(',');
      if (seen.has(key)) throw refuse('package.duplicate_name', item);
      seen.add(key);
      if (entry.method === 0 && entry.compressed !== entry.size) throw refuse('package.size_mismatch', item);
      const cap = entry.role === 'document' ? LIMITS.document : entry.role === 'resource' ? LIMITS.resource : Infinity;
      if (entry.size > cap) throw refuse('package.entry_too_large', item);
      if (entry.size > LIMITS.ratio * entry.compressed) throw refuse('package.compression_ratio', item);
    }
    // Step 4: the total of declared sizes.
    if (this.entries.reduce((sum, entry) => sum + entry.size, 0) > LIMITS.total)
      throw refuse('package.total_too_large');
  }

  /**
   * Step 5 for `entries`: each local header against the central directory, then (when `all`) P1's check that the
   * entries tile the file up to the central directory. Reads 30 bytes plus the name and 64 bytes of extra field for
   * each, merged where they touch, then whatever a longer extra field or a data descriptor needs.
   */
  async checkLocalHeaders(entries: Entry[], all: boolean) {
    entries = entries.filter((entry) => entry.end === undefined);
    const limit = this.directoryOffset;
    const guess = (entry: Entry) => Math.min(30 + entry.name.length + 64, Math.max(0, limit - entry.localOffset));
    await this.prefetch(entries.map((entry) => [entry.localOffset, guess(entry)]));
    // A second wave for longer extra fields and data descriptors.
    const more: [number, number][] = [];
    for (const entry of entries) {
      const at = entry.localOffset;
      if (at + 30 > limit) continue;
      const header = await this.bytes(at, 30);
      const length = 30 + u16(header, 26) + u16(header, 28);
      if (length > guess(entry) && at + length <= limit) more.push([at, length]);
      if (entry.flags & 0x08) more.push([at + length + entry.compressed, 16]);
    }
    await this.prefetch(more.map(([offset, length]) => [offset, Math.min(length, Math.max(0, limit - offset))]));
    for (const entry of entries) await this.checkLocalHeader(entry);
    if (all) this.checkTiling();
  }

  /** P1: the entries, each checked by step 5, tile the file up to the central directory without gaps or overlaps. */
  checkTiling() {
    const ranges = this.entries.map((entry) => [entry.localOffset, entry.end!]).sort((a, b) => a[0] - b[0]);
    const tiled =
      ranges.every((range, i) => i === 0 || ranges[i - 1][1] === range[0]) &&
      (ranges.length === 0 || ranges.at(-1)![1] === this.directoryOffset);
    if (!tiled) throw refuse('package.malformed');
  }

  private async checkLocalHeader(entry: Entry) {
    if (entry.end !== undefined) return;
    const limit = this.directoryOffset;
    const at = entry.localOffset;
    if (at + 30 > limit) throw refuse('package.malformed');
    const header = await this.bytes(at, 30);
    if (u32(header, 0) !== 0x04034b50) throw refuse('package.malformed');
    const [nameLength, extraLength] = [u16(header, 26), u16(header, 28)];
    const dataStart = at + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressed;
    if (dataEnd > limit) throw refuse('package.malformed');
    let descriptor: number | undefined;
    if (entry.flags & 0x08) {
      const signed = dataEnd + 4 <= limit && u32(await this.bytes(dataEnd, 4), 0) === 0x08074b50;
      descriptor = dataEnd + (signed ? 4 : 0);
      if (descriptor + 12 > limit) throw refuse('package.malformed');
    }
    const variable = await this.bytes(at + 30, nameLength + extraLength);
    const localName = variable.subarray(0, nameLength);
    const localExtra = variable.slice(nameLength);
    let values: number[];
    if (descriptor === undefined) values = [u32(header, 14), u32(header, 18), u32(header, 22)];
    else {
      const d = await this.bytes(descriptor, 12);
      values = [u32(d, 0), u32(d, 4), u32(d, 8)];
    }
    if (
      !equal(localName, entry.name) ||
      u16(header, 8) !== entry.method ||
      (u16(header, 6) & COMPARED_FLAGS) !== (entry.flags & COMPARED_FLAGS) ||
      values[0] !== entry.crc ||
      values[1] !== entry.compressed ||
      values[2] !== entry.size
    )
      throw refuse('package.local_header_mismatch', { item: entry.index });
    if (renames(localExtra, entry.name)) throw refuse('package.unsafe_name', { item: entry.index });
    entry.localExtra = localExtra;
    entry.dataStart = dataStart;
    entry.end = descriptor === undefined ? dataEnd : descriptor + 12;
  }

  /** The offset where the entry after `entry` starts: the next local header, or the central directory. */
  private nextOffset(entry: Entry) {
    let next = this.directoryOffset;
    for (const other of this.entries)
      if (other.localOffset > entry.localOffset && other.localOffset < next) next = other.localOffset;
    return next;
  }

  /**
   * With `localHeaders: 'on-read'`, reads the entry's whole span (local header, data, descriptor) at once, checks the
   * local header and that the span ends where the next entry starts.
   */
  private async ensureLocal(entry: Entry) {
    if (entry.end !== undefined) return;
    const next = this.nextOffset(entry);
    await this.prefetch([[entry.localOffset, next - entry.localOffset]]);
    await this.checkLocalHeader(entry);
    if (entry.end !== next) throw refuse('package.malformed');
  }

  /** P11: the entry's bytes, inflated at most one byte past the declared size, then its CRC-32. */
  async readEntry(entry: Entry) {
    await this.ensureLocal(entry);
    const raw = await this.bytes(entry.dataStart!, entry.compressed);
    const item = { item: entry.index };
    const inflate = this.options.inflate === 'native' ? inflateNative : this.options.inflate;
    const data = entry.method === 0 ? raw : await inflate(raw, entry.size, item);
    if (data.length !== entry.size) throw refuse('package.size_mismatch', item);
    if (crc32(data) !== entry.crc) throw refuse('package.crc_mismatch', item);
    return data;
  }

  find(role: Role, hash?: string) {
    return this.entries.find((entry) => entry.role === role && (hash === undefined || entry.hash === hash));
  }

  /** Step 6. */
  async checkMimetype() {
    const first = this.entries[0];
    if (!first || first.role !== 'mimetype') throw refuse('package.mimetype');
    if (first.localOffset !== 0 || first.method !== 0 || first.flags & 0x08 || first.centralExtra.length)
      throw refuse('package.mimetype');
    if (first.size !== MIMETYPE_BYTES.length) throw refuse('package.mimetype');
    await this.ensureLocal(first);
    if (first.localExtra!.length) throw refuse('package.mimetype');
    if (!equal(await this.readEntry(first), MIMETYPE_BYTES)) throw refuse('package.mimetype');
  }

  /**
   * Step 7 without the schema: P13's JSON reading and P14. `validate` is the v6 validation (the Studio module's
   * `validate(json, {"container": "package"})`, story E2-40); it runs after P14, as the contract orders it.
   */
  async readDocument(validate?: (bytes: Uint8Array) => boolean | Promise<boolean>) {
    const entry = this.find('document');
    if (!entry) throw refuse('package.missing_document');
    const bytes = await this.readEntry(entry);
    const document = parseStrictJson(bytes);
    if (document === undefined) throw refuse('package.document_invalid');
    const resources = (document as { resources?: unknown }).resources;
    if (Array.isArray(resources)) {
      const index = resources.findIndex((r) => r !== null && typeof r === 'object' && 'dataBase64' in r);
      if (index >= 0) throw refuse('package.data_base64', { item: index, field: 'resources' });
    }
    if (validate && !(await validate(bytes))) throw refuse('package.document_invalid');
    this.document = document;
    return { document: document as StudioDocument, bytes };
  }

  /** Step 8 for one resource of the document, by its index in `resources`: present, length, P11, then SHA-256. */
  async readResource(item: number) {
    const resource = (this.document as StudioDocument).resources[item];
    const details: Details = { item, field: 'resources' };
    const entry = this.find('resource', resource.sha256);
    if (!entry) throw refuse('package.missing_resource', details);
    if (entry.size !== resource.byteLength) throw refuse('package.resource_length', details);
    const data = await this.readEntry(entry);
    if ((await sha256(data)) !== resource.sha256) throw refuse('package.resource_hash', details);
    return data;
  }

  /** Step 9: the notices, which never refuse the package. Reads `meta.json` and `thumbnail.png` when present. */
  async notices(read: Set<string>) {
    const notices: PackageError[] = [];
    for (const entry of this.entries) {
      if (entry.role === 'unknown') notices.push(new PackageError('package.unknown_entry', { item: entry.index }));
      if (entry.role === 'resource' && !read.has(entry.hash!))
        notices.push(new PackageError('package.unreferenced_resource', { item: entry.index }));
    }
    const meta = this.find('meta');
    if (!meta) notices.push(new PackageError('package.meta_ignored'));
    else if (!(
      meta.size <= LIMITS.meta &&
      (await this.readEntry(meta).then(
        (m) => this.metaAgrees(m),
        () => false,
      ))
    ))
      notices.push(new PackageError('package.meta_ignored', { item: meta.index }));
    const thumbnail = this.find('thumbnail');
    if (
      thumbnail &&
      !(thumbnail.size <= LIMITS.thumbnail && (await this.readEntry(thumbnail).then(isThumbnail, () => false)))
    )
      notices.push(new PackageError('package.thumbnail_ignored', { item: thumbnail.index }));
    return notices.sort(
      (a, b) =>
        (a.details?.item ?? -1) - (b.details?.item ?? -1) ||
        NOTICE_ORDER.indexOf(a.code) - NOTICE_ORDER.indexOf(b.code),
    );
  }

  private metaAgrees(bytes: Uint8Array) {
    const meta = parseStrictJson(bytes) as Record<string, unknown> | undefined;
    const document = this.document as Record<string, unknown>;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return false;
    const generator = meta.generator as Record<string, unknown> | undefined;
    return (
      typeof generator?.name === 'string' &&
      typeof generator?.version === 'string' &&
      'schemaVersion' in meta &&
      jsonEqual(meta.schemaVersion, document.version) &&
      'createdAt' in meta &&
      jsonEqual(meta.createdAt, document.createdAt) &&
      'modifiedAt' in meta &&
      jsonEqual(meta.modifiedAt, document.modifiedAt)
    );
  }
}

export interface StudioDocument {
  pages: { id: string; elements: unknown[] }[];
  resources: { sha256: string; byteLength: number; mediaType: string; name?: string }[];
  fonts?: { source?: { resource?: string } }[];
  [key: string]: unknown;
}

/** The resources a page needs: those its elements name (groups included) and every font's. */
export function pageResources(document: StudioDocument, page: number) {
  const hashes = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      const object = value as Record<string, unknown>;
      if (typeof object.resource === 'string') hashes.add(object.resource);
      Object.values(object).forEach(walk);
    }
  };
  walk(document.pages[page].elements);
  for (const font of document.fonts ?? []) if (font.source?.resource) hashes.add(font.source.resource);
  return document.resources.flatMap((resource, item) => (hashes.has(resource.sha256) ? [item] : []));
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (a === null || b === null || typeof a !== 'object') return a === b;
  if (Array.isArray(a))
    return a.length === (b as unknown[]).length && a.every((x, i) => jsonEqual(x, (b as unknown[])[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => k in (b as object) && jsonEqual((a as never)[k], (b as never)[k]));
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/**
 * P13's reading: strict UTF-8 without a byte-order mark, no lone surrogate, finite numbers, integers within 2^53 - 1;
 * `JSON.parse` already keeps the last of a repeated member. Undefined when the bytes break any of this.
 */
export function parseStrictJson(bytes: Uint8Array): unknown {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(bytes));
  } catch {
    return undefined;
  }
  const ok = (v: unknown): boolean => {
    if (typeof v === 'number') return Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v));
    if (typeof v === 'string') return !LONE_SURROGATE.test(v);
    if (Array.isArray(v)) return v.every(ok);
    if (v && typeof v === 'object') return Object.entries(v).every(([k, x]) => !LONE_SURROGATE.test(k) && ok(x));
    return true;
  };
  return ok(value) ? value : undefined;
}

function isThumbnail(png: Uint8Array) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52];
  if (png.length < 24 || signature.some((byte, i) => png[i] !== byte)) return false;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  return width >= 1 && width <= LIMITS.thumbnailSide && height >= 1 && height <= LIMITS.thumbnailSide;
}

export async function sha256(data: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Inflates `raw` to at most `size` bytes (P11), or throws a `PackageError` naming `item`. */
export type Inflater = (raw: Uint8Array, size: number, item: Details) => Uint8Array | Promise<Uint8Array>;

/** Input is fed in slices this large, so one slice can inflate to at most about 1,032 times it. */
export const SLICE = 16 * 1024;

/**
 * P11 with `DecompressionStream('deflate-raw')`: refuses output past `size` as soon as it appears, and a stream that
 * cannot be decoded, ends early or leaves bytes after its final block (the stream errors) as malformed.
 */
async function inflateNative(raw: Uint8Array, size: number, item: Details) {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let writeFailed = false;
  const pump = (async () => {
    for (let at = 0; at < raw.length; at += SLICE) await writer.write(raw.subarray(at, at + SLICE));
    await writer.close();
  })().catch(() => {
    writeFailed = true;
  });
  const out = new Uint8Array(size);
  let produced = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (produced + value.length > size) {
        await reader.cancel().catch(() => {});
        await pump;
        throw refuse('package.size_mismatch', item);
      }
      out.set(value, produced);
      produced += value.length;
    }
  } catch (error) {
    if (error instanceof PackageError) throw error;
    await pump;
    throw refuse('package.malformed', item);
  }
  await pump;
  if (writeFailed) throw refuse('package.malformed', item);
  return produced === size ? out : out.subarray(0, produced);
}
