// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The real-Drive check of spike S7, run by the product owner with their own OAuth access token (README.md, "Real
 * Drive"). It asks Drive API v3 what the mock in tools/serve.mjs could only assume: does `files.get?alt=media` (and
 * `revisions.get?alt=media`) answer `Range` with 206 to a browser, which response headers can the page read, and how
 * long does the lazy open of a 50 MB package take. The token stays in this page's memory and is sent only to
 * https://www.googleapis.com. The result is JSON for evidence/drive-real.json.
 */
import { firstPage } from '../src/first-page.ts';
import { HttpRangeSource } from '../src/source.ts';

/** `?api=https://localhost:PORT` points the check at the spike's mock (tools/serve.mjs) to test the page itself. */
const override = new URLSearchParams(location.search).get('api');
const API = override && /^https:\/\/localhost:\d+$/.test(override) ? override : 'https://www.googleapis.com';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const out = $('out') as HTMLPreElement;
const report: Record<string, unknown> = {};
const show = () => (out.textContent = JSON.stringify(report, null, 2));
const ms = (start: number) => Math.round((performance.now() - start) * 10) / 10;

function headersOf(response: Response) {
  const readable: Record<string, string> = {};
  response.headers.forEach((value, key) => (readable[key] = value));
  return readable;
}

async function call(path: string, token: string, init: RequestInit = {}) {
  const start = performance.now();
  const response = await fetch(API + path, {
    cache: 'no-store',
    ...init,
    headers: { Authorization: 'Bearer ' + token, ...(init.headers as Record<string, string>) },
    credentials: 'omit',
  });
  return { response, ms: ms(start) };
}

async function ranged(label: string, path: string, token: string, range: string, cache: RequestCache = 'no-store') {
  try {
    const { response, ms: firstByteMs } = await call(path, token, { headers: { Range: range }, cache });
    const start = performance.now();
    const body = await response.arrayBuffer();
    report[label] = {
      range,
      cache,
      status: response.status,
      readableHeaders: headersOf(response),
      contentRangeReadable: response.headers.get('content-range') !== null,
      bodyBytes: body.byteLength,
      headersMs: firstByteMs,
      bodyMs: ms(start),
    };
  } catch (error) {
    report[label] = { range, error: String(error) };
  }
  show();
}

async function upload(token: string, file: File) {
  const start = performance.now();
  const { response } = await call('/upload/drive/v3/files?uploadType=resumable&fields=id,size,headRevisionId', token, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'application/vnd.makersbrain.studio+zip',
      'X-Upload-Content-Length': String(file.size),
    },
    body: JSON.stringify({ name: `s7-check-${file.name}`, mimeType: 'application/vnd.makersbrain.studio+zip' }),
  });
  const location = response.headers.get('location');
  report.uploadSession = {
    status: response.status,
    readableHeaders: headersOf(response),
    locationReadable: location !== null,
  };
  show();
  if (!location) throw new Error('the resumable session URI (Location) is not readable from the page');
  const put = await fetch(location, { method: 'PUT', body: file, credentials: 'omit' });
  const created = await put.json();
  report.upload = { status: put.status, bytes: file.size, ms: ms(start), id: created.id };
  show();
  return created.id as string;
}

$('run').addEventListener('click', async () => {
  const token = ($('token') as HTMLInputElement).value.trim();
  let id = ($('file-id') as HTMLInputElement).value.trim();
  const file = ($('pick') as HTMLInputElement).files?.[0];
  for (const key of Object.keys(report)) delete report[key];
  report.ranAt = new Date().toISOString();
  report.userAgent = navigator.userAgent;
  report.origin = location.origin;
  try {
    if (!id && file) id = await upload(token, file);
    if (!id) throw new Error('give a file ID or pick a package to upload');
    const meta = await call(
      `/drive/v3/files/${id}?fields=id,size,version,headRevisionId,mimeType,sha256Checksum`,
      token,
    );
    const metadata = await meta.response.json();
    report.metadata = {
      status: meta.response.status,
      ms: meta.ms,
      size: metadata.size,
      version: metadata.version,
      headRevisionId: metadata.headRevisionId,
      hasSha256: Boolean(metadata.sha256Checksum),
    };
    show();
    const size = Number(metadata.size);
    const media = `/drive/v3/files/${id}?alt=media`;
    const pinned = `/drive/v3/files/${id}/revisions/${metadata.headRevisionId}?alt=media`;
    // With cache 'no-store', Chromium and Firefox send a preflight before every request; with 'default', once
    // (evidence/preflight-cache.jsonl). Compare the times of the second and third request of each pair.
    await ranged('rangeFirst100', media, token, 'bytes=0-99');
    await ranged('rangeFirst100Again', media, token, 'bytes=0-99');
    await ranged('rangeFirst100CacheDefault', media, token, 'bytes=0-99', 'default');
    await ranged('rangeFirst100CacheDefaultAgain', media, token, 'bytes=0-99', 'default');
    await ranged('rangeSuffix64k', media, token, 'bytes=-65536');
    await ranged('rangeOpenEnded', media, token, `bytes=${size - 1000}-`);
    await ranged('rangePastEnd', media, token, `bytes=${size}-${size + 99}`);
    await ranged('rangeRevision', pinned, token, 'bytes=0-99');
    // Eight ranges at once, as the lazy open's local-header wave does. Chromium queues same-URL requests that use
    // its HTTP cache (`default`), and preflights each with `no-store` (evidence/parallel-ranges.jsonl).
    for (const [label, cache] of [
      ['parallel8NoStore', 'no-store'],
      ['parallel8CacheDefault', 'default'],
      ['parallel8NoCache', 'no-cache'],
    ] as const) {
      const start = performance.now();
      const parallel = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          call(media, token, { headers: { Range: `bytes=${i * 4096}-${i * 4096 + 1023}` }, cache }).then(async (r) => ({
            status: r.response.status,
            bytes: (await r.response.arrayBuffer()).byteLength,
          })),
        ),
      );
      report[label] = { ms: ms(start), statuses: parallel.map((p) => p.status), bytes: parallel.map((p) => p.bytes) };
      show();
    }
    // The lazy open of the pinned revision (the v6 validation is left out here).
    for (const [label, cache] of [
      ['lazyOpenNoStore1', 'no-store'],
      ['lazyOpenNoStore2', 'no-store'],
      ['lazyOpenNoCache1', 'no-cache'],
      ['lazyOpenNoCache2', 'no-cache'],
    ] as const) {
      const source = new HttpRangeSource(API + pinned, size, token, {}, cache);
      try {
        report[label] = await firstPage(source, { localHeaders: 'parallel', head: 128 * 1024 });
      } catch (error) {
        report[label] = { error: String(error), reads: source.log.length };
      }
      show();
    }
    if (($('whole') as HTMLInputElement).checked) {
      const whole = await call(media, token);
      const begin = performance.now();
      const bytes = (await whole.response.arrayBuffer()).byteLength;
      report.wholeDownload = { status: whole.response.status, headersMs: whole.ms, bodyMs: ms(begin), bytes };
      show();
    }
    report.done = true;
  } catch (error) {
    report.error = String(error);
  }
  show();
});

$('save').addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([out.textContent ?? ''], { type: 'application/json' }));
  link.download = 'drive-real.json';
  link.click();
});
