// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where a package's bytes come from. The reader asks for byte ranges and never for the whole file: a `File` or `Blob`
 * answers with `Blob.slice`, Drive with an HTTP range request.
 */
export interface ReadRecord {
  offset: number;
  length: number;
  start: number;
  end: number;
}

export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
  /** The bytes as a `Blob` without reading them, where the source can (a file on disk); else undefined. */
  slice?(offset: number, length: number, type?: string): Blob;
  readonly log: ReadRecord[];
}

const now = () => performance.now();

export class BlobSource implements ByteSource {
  readonly log: ReadRecord[] = [];
  readonly blob: Blob;
  constructor(blob: Blob) {
    this.blob = blob;
  }
  get size() {
    return this.blob.size;
  }
  async read(offset: number, length: number) {
    const start = now();
    const bytes = new Uint8Array(await this.blob.slice(offset, offset + length).arrayBuffer());
    if (bytes.length !== length) throw new RangeError('short read');
    this.log.push({ offset, length, start, end: now() });
    return bytes;
  }
  slice(offset: number, length: number, type = '') {
    return this.blob.slice(offset, offset + length, type);
  }
}

/** An in-memory copy of the whole file: the baseline that reads everything first. */
export class BytesSource implements ByteSource {
  readonly log: ReadRecord[] = [];
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  get size() {
    return this.bytes.length;
  }
  async read(offset: number, length: number) {
    const start = now();
    if (offset + length > this.bytes.length) throw new RangeError('short read');
    const bytes = this.bytes.subarray(offset, offset + length);
    this.log.push({ offset, length, start, end: now() });
    return bytes;
  }
}

export class RangeNotHonoured extends Error {}

/**
 * Drive's media endpoint (`files/{id}?alt=media`, or `files/{id}/revisions/{revisionId}?alt=media` to pin the bytes
 * that were opened) read with `Range: bytes=a-b` and the OAuth bearer token. The total size comes from the file's
 * metadata (`size`), because a browser may not read `Content-Range`: Drive does not list it in
 * `Access-Control-Expose-Headers` (see the record). A `200` instead of a `206` means the range was ignored: the body is
 * cancelled, not downloaded.
 */
export class HttpRangeSource implements ByteSource {
  readonly log: ReadRecord[] = [];
  readonly headers: Record<string, string>;
  readonly url: string;
  readonly size: number;
  /**
   * Chromium (no-store, no-cache, reload) and Firefox (no-store, reload) skip the CORS preflight cache for these fetch
   * cache modes, so every read costs a preflight first (evidence/preflight-cache.jsonl); `default` keeps one preflight.
   */
  readonly cache: RequestCache;
  constructor(
    url: string,
    size: number,
    token: string,
    extraHeaders: Record<string, string> = {},
    cache: RequestCache = 'no-store',
  ) {
    this.url = url;
    this.size = size;
    this.cache = cache;
    this.headers = { ...extraHeaders, Authorization: 'Bearer ' + token };
  }
  async read(offset: number, length: number) {
    const start = now();
    const response = await fetch(this.url, {
      headers: { ...this.headers, Range: `bytes=${offset}-${offset + length - 1}` },
      cache: this.cache,
      credentials: 'omit',
      redirect: 'error',
    });
    if (response.status !== 206) {
      await response.body?.cancel();
      throw new RangeNotHonoured(`status ${response.status}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== length) throw new RangeError(`short read: ${bytes.length} of ${length}`);
    this.log.push({ offset, length, start, end: now() });
    return bytes;
  }
}

/** How many waves of requests a log needs: reads that overlap in time share a wave. */
export function roundTrips(log: ReadRecord[]) {
  const sorted = [...log].sort((a, b) => a.start - b.start);
  let waves = 0;
  let waveEnd = -Infinity;
  for (const record of sorted) {
    if (record.start >= waveEnd) {
      waves++;
      waveEnd = record.end;
    } else waveEnd = Math.max(waveEnd, record.end);
  }
  return waves;
}
