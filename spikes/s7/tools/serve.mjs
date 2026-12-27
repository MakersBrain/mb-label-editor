// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Two local servers for the spike:
 *
 * - the page server, plain HTTP/1.1 on 127.0.0.1:PORT (default 47101): bench/, drive-check/ and out/;
 * - a Drive-like server, HTTP/2 over TLS (self-signed) on localhost:DRIVE_PORT (default 47102), another origin, so
 *   the browser makes real CORS preflights and applies Access-Control-Expose-Headers. It answers as Drive API v3 did
 *   when probed on 2026-12-26 (tools/drive-cors-probe.sh, evidence/drive-cors-probe.txt): the preflight's allowed
 *   methods, headers and max-age; the media server's exposed headers (no Content-Range); `Range: bytes=a-b` with 206 and
 *   Content-Range; files.get metadata; revisions.get media; and resumable and media uploads.
 *
 * POST /control on the page server sets the simulated round trip (`rttMs`, added before each response's first byte,
 * preflights included) and bandwidth (`downBps`, `upBps`, shared by all streams, as one access link), and clears the
 * request log; GET /control returns the log. Files: id `pkg20` is out/package-20p.mbs, `pkg1004` out/package-1004.mbs,
 * each with head revision `rev1`.
 *
 *   node tools/serve.mjs            (PORT, DRIVE_PORT override the ports; HOST=0.0.0.0 PAGE_TLS=1 serves the pages
 *                                    to the LAN over HTTPS, for the real-Drive check from a phone)
 */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createSecureServer } from 'node:http2';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 47101);
const DRIVE_PORT = Number(process.env.DRIVE_PORT ?? 47102);
export const TOKEN = 'spike-s7-token';
const files = {
  pkg20: { path: resolve(root, 'out/package-20p.mbs'), name: 'spike-20-pages.mbs' },
  pkg1004: { path: resolve(root, 'out/package-1004.mbs'), name: 'spike-1004-entries.mbs' },
};
const settings = { rttMs: 0, downBps: 0, upBps: 0 };
let log = [];
const uploads = new Map();

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.map': 'application/json',
  '.mbs': 'application/vnd.makersbrain.studio+zip',
};

// A self-signed certificate for localhost, made once with the shell's openssl.
const certDir = resolve(root, 'out/cert');
if (!existsSync(join(certDir, 'cert.pem'))) {
  mkdirSync(certDir, { recursive: true });
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '30',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
      '-keyout',
      join(certDir, 'key.pem'),
      '-out',
      join(certDir, 'cert.pem'),
    ],
    { stdio: 'ignore' },
  );
}

/** PAGE_TLS=1 serves the pages over HTTPS with the same certificate: a page opened from a phone by the computer's LAN
 * address is then a secure context (crypto.subtle), once the certificate warning is accepted. */
const PAGE_TLS = process.env.PAGE_TLS === '1';
const pageServer = (handler) =>
  PAGE_TLS
    ? createHttpsServer(
        { key: readFileSync(join(certDir, 'key.pem')), cert: readFileSync(join(certDir, 'cert.pem')) },
        handler,
      )
    : createServer(handler);

pageServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/control') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        Object.assign(settings, JSON.parse(body || '{}'));
        log = [];
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(settings));
      });
    } else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ settings, log }));
    return;
  }
  let path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
  const file = join(root, path);
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, {
    'content-type': types[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
}).listen(PORT, process.env.HOST ?? '127.0.0.1', () =>
  console.log(`page server ${PAGE_TLS ? 'https' : 'http'}://${process.env.HOST ?? '127.0.0.1'}:${PORT}/bench/`),
);

/** One shared link: each chunk waits for the bytes before it, at `bps`. */
const links = { down: 0, up: 0 };
async function pace(direction, bytes) {
  const bps = direction === 'down' ? settings.downBps : settings.upBps;
  if (!bps) return;
  const now = performance.now();
  const start = Math.max(now, links[direction]);
  links[direction] = start + (bytes * 8 * 1000) / bps;
  const wait = links[direction] - now;
  if (wait > 1) await new Promise((r) => setTimeout(r, wait));
}
const delay = () => (settings.rttMs ? new Promise((r) => setTimeout(r, settings.rttMs)) : Promise.resolve());

/** What Drive's servers sent to a browser origin on 2026-12-26 (evidence/drive-cors-probe.txt). */
const MEDIA_EXPOSE =
  'Content-Length, Date, Server, Transfer-Encoding, X-GUploader-UploadID, X-Google-Trace, date, server, vary';
const JSON_EXPOSE = 'www-authenticate,date,server,content-length,vary,vary,vary';
const cors = (req, expose) => ({
  'access-control-allow-origin': req.headers.origin ?? '*',
  vary: 'Origin, X-Origin',
  ...(expose ? { 'access-control-expose-headers': expose } : {}),
});

async function readBody(req) {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  return Buffer.concat(parts);
}

/** DRIVE_TLS=0 serves the Drive-like origin over plain HTTP/1.1 instead (to see what the certificate changes). */
const TLS = process.env.DRIVE_TLS !== '0';
const driveServer = (handler) =>
  TLS
    ? createSecureServer(
        {
          key: readFileSync(join(certDir, 'key.pem')),
          cert: readFileSync(join(certDir, 'cert.pem')),
          allowHTTP1: true,
        },
        handler,
      )
    : createServer(handler);
driveServer(async (req, res) => {
  const started = performance.now();
  const url = new URL(req.url, `https://${req.headers.host}`);
  const entry = {
    method: req.method,
    path: url.pathname + url.search,
    range: req.headers.range,
    protocol: req.httpVersion,
    t: started,
  };
  log.push(entry);
  await delay();
  const send = (status, headers, body) => {
    entry.status = status;
    res.writeHead(status, headers);
    res.end(body);
  };
  if (req.method === 'OPTIONS') {
    return send(200, {
      ...cors(req),
      'access-control-allow-methods': 'DELETE,GET,HEAD,OPTIONS,PATCH,POST,PUT',
      'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '',
      'access-control-max-age': '3600',
      'content-type': 'text/html',
      'content-length': '0',
    });
  }
  if (req.headers.authorization !== 'Bearer ' + TOKEN)
    return send(
      401,
      {
        ...cors(req, JSON_EXPOSE),
        'content-type': 'application/json; charset=UTF-8',
        'www-authenticate': 'Bearer realm="https://accounts.google.com/", error="invalid_token"',
      },
      '{"error":{"code":401}}',
    );
  // Uploads (Q5): resumable sessions and uploadType=media.
  if (url.pathname.startsWith('/upload/drive/v3/files')) {
    const type = url.searchParams.get('uploadType');
    if (type === 'resumable' && !url.searchParams.has('upload_id')) {
      const id = String(uploads.size + 1);
      uploads.set(id, { received: 0, total: Number(req.headers['x-upload-content-length'] ?? 0) });
      await readBody(req);
      return send(200, {
        ...cors(req, 'Location, X-GUploader-UploadID'),
        location: `${TLS ? 'https' : 'http'}://localhost:${DRIVE_PORT}/upload/drive/v3/files?uploadType=resumable&upload_id=${id}`,
        'content-length': '0',
      });
    }
    const body = await readBody(req);
    await pace('up', body.length);
    if (type === 'resumable') {
      const session = uploads.get(url.searchParams.get('upload_id'));
      const range = /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(req.headers['content-range'] ?? '');
      session.received = range ? Number(range[2]) + 1 : session.received + body.length;
      entry.bytes = body.length;
      if (range && range[3] !== '*' && session.received < Number(range[3]))
        return send(308, {
          ...cors(req, 'Range, X-GUploader-UploadID'),
          range: `bytes=0-${session.received - 1}`,
          'content-length': '0',
        });
    }
    entry.bytes = body.length;
    return send(
      200,
      { ...cors(req, JSON_EXPOSE), 'content-type': 'application/json; charset=UTF-8' },
      JSON.stringify({ id: 'uploaded', size: String(body.length) }),
    );
  }
  const match = /^\/drive\/v3\/files\/([\w-]+)(?:\/revisions\/([\w-]+))?$/.exec(url.pathname);
  const file = match && files[match[1]];
  if (!file || (match[2] && match[2] !== 'rev1') || !existsSync(file.path))
    return send(
      404,
      { ...cors(req, JSON_EXPOSE), 'content-type': 'application/json; charset=UTF-8' },
      '{"error":{"code":404}}',
    );
  const size = statSync(file.path).size;
  if (url.searchParams.get('alt') !== 'media')
    return send(
      200,
      { ...cors(req, JSON_EXPOSE), 'content-type': 'application/json; charset=UTF-8' },
      JSON.stringify({
        id: match[1],
        name: file.name,
        mimeType: 'application/vnd.makersbrain.studio+zip',
        size: String(size),
        version: '7',
        headRevisionId: 'rev1',
      }),
    );
  let start = 0;
  let end = size - 1;
  let status = 200;
  const headers = {
    ...cors(req, MEDIA_EXPOSE),
    'content-type': 'application/vnd.makersbrain.studio+zip',
    'x-guploader-uploadid': 'spike',
    'accept-ranges': 'bytes',
  };
  // MEDIA_CACHE_CONTROL: the media responses' Cache-Control (none by default; Drive's 403 carried
  // `private, max-age=0`, evidence/drive-cors-probe.txt).
  if (process.env.MEDIA_CACHE_CONTROL) headers['cache-control'] = process.env.MEDIA_CACHE_CONTROL;
  if (req.headers.range) {
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (r && r[1] === '' && r[2] !== '') [start, end] = [Math.max(0, size - Number(r[2])), size - 1];
    else if (r && r[1] !== '') [start, end] = [Number(r[1]), r[2] === '' ? size - 1 : Math.min(size - 1, Number(r[2]))];
    if (!r || start > end || start >= size) return send(416, { ...headers, 'content-range': `bytes */${size}` });
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['content-length'] = String(end - start + 1);
  entry.status = status;
  entry.bytes = end - start + 1;
  res.writeHead(status, headers);
  const stream = createReadStream(file.path, { start, end, highWaterMark: 16 * 1024 });
  for await (const chunk of stream) {
    await pace('down', chunk.length);
    if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
  }
  res.end();
  entry.ms = performance.now() - started;
}).listen(DRIVE_PORT, 'localhost', () =>
  console.log(`drive server ${TLS ? 'https' : 'http'}://localhost:${DRIVE_PORT}/drive/v3/files/pkg20`),
);
