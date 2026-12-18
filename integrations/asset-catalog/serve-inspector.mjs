// Run with the web dev shell from the editor repository.
// nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c node integrations/asset-catalog/serve-inspector.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const address = '127.0.0.1';
const port = Number(process.env.INSPECTOR_PORT || 4396);
const upstream = 'http://127.0.0.1:8766';
const allowed =
  /^\/v1\/(?:facets|font-facets|assets(?:\/[a-zA-Z0-9._-]+\/(?:content|preview))?|fonts(?:\/[a-zA-Z0-9._-]+\/(?:preview|files\/[a-zA-Z0-9._-]+))?)$/;
const file = new URL('../../dist/concepts/single-inspector.html', import.meta.url);

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  const deny = () => res.writeHead(403).end();
  if (req.method !== 'GET' || req.headers.host !== address + ':' + port) return deny();
  try {
    if (req.url === '/' || req.url === '/single-inspector.html') {
      const html = (await readFile(file, 'utf8'))
        .replace(/connect-src [^;]+;/, "connect-src 'self' https://api.fontsource.org https://cdn.jsdelivr.net;")
        .replace('// Optional local preview adapter', () => 'mbs.client=(' + catalogClient.toString() + ')();');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    if (req.url === '/favicon.ico') {
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/font-catalog/picker.js' || /^\/font-catalog\/faces\/[a-f0-9]{64}\.css$/.test(req.url)) {
      const script = req.url.endsWith('.js');
      if (
        req.headers['sec-fetch-site'] !== 'same-origin' ||
        req.headers['sec-fetch-dest'] !== (script ? 'script' : 'style')
      )
        return deny();
      const bytes = await readFile(new URL('.' + req.url, file));
      res
        .writeHead(200, { 'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' })
        .end(bytes);
      return;
    }
    // Only the inspector can request a catalog route. Never forward cookies,
    // secret environment variables, alternate destinations or redirects.
    if (req.headers['x-inspector'] !== 'mbs-assets' || req.headers['sec-fetch-site'] !== 'same-origin') return deny();
    const url = new URL(req.url, upstream);
    if (url.origin !== upstream || !allowed.test(url.pathname) || url.username || url.password) return deny();
    const headers = {};
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    const reply = await fetch(url, {
      headers,
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(16000)]),
      redirect: 'error',
    });
    if (!reply.ok) {
      res.writeHead(reply.status).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': reply.headers.get('content-type') || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    if (reply.body) await pipeline(Readable.fromWeb(reply.body), res);
    else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
});
server.listen(port, address, () =>
  console.log('MakersBrain preview on http://' + address + ':' + port + '/#mbs-assets'),
);

function catalogClient() {
  // Injected only by the optional loopback preview server.
  let token = '',
    generation = 0,
    controller,
    timer,
    connecting = false,
    problem = '';
  let catalog = { providers: [], categories: [], rows: [] },
    key = '',
    kind = '';
  const formats = {
    brother: 'Brother',
    printmaster: 'PrintMaster',
    google: 'Google Fonts',
    nerd: 'Nerd Fonts',
    local: 'Local',
  };
  const pretty = (v) => (Object.hasOwn(formats, v) ? formats[v] : v.charAt(0).toUpperCase() + v.slice(1));
  function reset() {
    generation++;
    clearTimeout(timer);
    controller?.abort();
    controller = new AbortController();
    for (const entry of catalog.rows) if (entry.url) URL.revokeObjectURL(entry.url);
    catalog = { providers: [], categories: [], rows: [] };
    key = kind = '';
    connecting = false;
  }
  async function get(path, signal, access = token) {
    if (!/^\/v1\/(assets|fonts|facets|font-facets)([/?]|$)/.test(path)) throw Error('Invalid catalog path.');
    const headers = { 'X-Inspector': 'mbs-assets' };
    if (access) headers.Authorization = 'Bearer ' + access;
    const response = await fetch(path, {
      headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    if (response.status === 401 || response.status === 403) throw Error('Check the session token and try again.');
    if (!response.ok)
      throw Error(
        response.status === 502
          ? 'The asset server is unavailable.'
          : 'Catalog request failed (' + response.status + ').',
      );
    return response;
  }
  const message = (e) =>
    e.name === 'TimeoutError'
      ? 'The catalog timed out. Try again.'
      : e instanceof TypeError
        ? 'Could not reach the catalog. Check the connection.'
        : e.message;
  const settings = () =>
    mbs.live
      ? `<div class="note good">${icon('saved')} Connected for this tab</div><div class="hint">Disconnecting clears the token and restores sample results. Placed assets stay on your label.</div>${btn('liblive-disconnect', 'Disconnect', 'outlined')}`
      : `<label class="field">Session token<input type="password" data-token autocomplete="off" spellcheck="false" placeholder="Optional for open catalogs" ${connecting ? 'disabled' : ''}></label>
     <div class="hint">The token stays in this tab until you disconnect or reload. Only searches and asset requests go to the catalog.</div>
     ${problem ? `<div role="alert" class="note warn">${escape(problem)}</div>` : ''}
     ${btn('liblive-connect', connecting ? 'Connecting…' : 'Connect to mbs-assets', 'primary', 'server', connecting ? 'disabled' : '')}`;
  const loader = (title) => `<div role="status" class="lib-nothing">${icon('server')}<strong>${title}</strong></div>`;
  const active = () => page === 'library' && lib.section === 'mbs' && !lib.settings && !mbs.panel && mbs.live;
  const refresh = () => {
    if (active()) refreshLibrary();
  };
  function failed(e) {
    return `<div role="alert" class="lib-nothing">${icon('alert')}<strong>${escape(message(e))}</strong><div class="row">${btn('liblive-retry', 'Retry', 'outlined')}${btn('libserver', 'Server settings', 'outlined')}</div></div>`;
  }
  function card(a, selected) {
    const category =
      a.category && a.category !== 'unknown'
        ? pretty(a.category)
        : a.faces?.length > 1
          ? a.faces.length + ' styles'
          : '';
    const detail = a.fontFile ? 'Font file' : [pretty(a.provider), category].filter(Boolean).join(' · ');
    const thumb = a.url ? `<img alt="" src="${a.url}">` : a.kind === 'fonts' ? 'Aa' : icon('image');
    const text = `<span class="sample-block${a.kind === 'fonts' ? ' server-face' : ''}">${thumb}</span><span class="lib-title"><span class="entry-name">${escape(a.name)}<small>${escape(detail)}</small></span></span>`;
    return `<div class="lib-entry server-card ${selected ? 'active-entry' : ''}">${btn('libchoose-' + a.id, text, 'lib-choose', '', `aria-label="${escape(a.name + ', ' + detail)}" aria-pressed="${selected}"`)}</div>`;
  }
  async function thumbnail(a, rev, signal) {
    // Avoid server downloads for uncached faces until the user applies one.
    if ((a.kind === 'fonts' && a.availability === 'remote') || !a.previewUrl) return;
    try {
      const path =
        a.previewUrl + (a.kind === 'fonts' ? '?text=' + encodeURIComponent(a.name.slice(0, 100)) + '&size=42' : '');
      const blob = await (await get(path, signal)).blob();
      if (generation !== rev || a.faceIndex !== undefined || !blob.type.startsWith('image/')) return;
      a.url = URL.createObjectURL(blob);
      const target = $(`[data-do="libchoose-${a.id}"] .sample-block`);
      if (target) {
        const image = new Image();
        image.alt = '';
        image.src = a.url;
        target.replaceChildren(image);
      }
    } catch {}
  }
  function results() {
    const n = catalogCount(),
      next = JSON.stringify([lib.kind, lib.query, mbs.provider, mbs.category, lib.cursor, n]);
    if (key === next) return catalog;
    const prev = kind === lib.kind ? catalog : null;
    reset();
    kind = lib.kind;
    key = next;
    const rev = generation,
      signal = controller.signal,
      font = kind === 'fonts';
    const params = new URLSearchParams({ q: lib.query, page: lib.cursor + 1, pageSize: n });
    if (mbs.provider) params.set('provider', mbs.provider);
    if (mbs.category) params.set('category', mbs.category);
    catalog = {
      providers: prev?.providers || [],
      categories: prev?.categories || [],
      rows: [],
      notice: loader('Searching mbs-assets…'),
    };
    timer = setTimeout(async () => {
      try {
        const [result, facets] = await Promise.all([
          get('/v1/' + (font ? 'fonts' : 'assets') + '?' + params, signal).then((r) => r.json()),
          prev?.facets || get(font ? '/v1/font-facets' : '/v1/facets', signal).then((r) => r.json()),
        ]);
        if (generation !== rev) return;
        if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total))
          throw Error('Unexpected catalog response.');
        if (result.total && !result.items.length && lib.cursor) {
          lib.cursor = 0;
          refresh();
          return;
        }
        const rows = result.items.map((item, i) => ({
          previewUrl: item.previewUrl,
          contentUrl: item.contentUrl,
          faces: item.faces,
          availability: item.availability,
          kind,
          live: true,
          id: 'result' + rev + 'x' + i,
          name: String(font ? item.family : item.title || 'Untitled'),
          provider: String(item.provider || 'mbs-assets'),
          category: String(item.category || ''),
          fontFile: !font && item.category === 'font',
        }));
        catalog = {
          providers: facets.providers.map((p) => p.value),
          categories: facets.categories.map((p) => p.value),
          rows,
          total: result.total,
          facets,
        };
        refresh();
        for (const entry of rows) void thumbnail(entry, rev, signal);
      } catch (e) {
        if (rev === generation) {
          catalog.notice = failed(e);
          refresh();
        }
      }
    }, 180);
    return catalog;
  }
  const defaultIndex = (faces) =>
    Math.max(
      0,
      faces.findIndex((f) => f.weight === 400 && f.style === 'normal'),
    );
  function faceData(item, face) {
    if (!item.blobs) item.blobs = new Map();
    const path = face.fileUrl;
    if (!item.blobs.has(path)) {
      const request = get(path, controller.signal)
        .then((r) => r.blob())
        .catch((e) => {
          item.blobs.delete(path);
          throw e;
        });
      item.blobs.set(path, request);
    }
    return item.blobs.get(path);
  }
  async function showVariant(item, index) {
    const rev = generation;
    item.faceIndex = index;
    const target = () => $('[data-do="libchoose-' + item.id + '"] .sample-block');
    const valid = () => generation === rev && item.faceIndex === index && active();
    if (target()) target().textContent = '…';
    try {
      const blob = await faceData(item, item.faces[index]);
      if (!valid()) return;
      const name = 'Preview' + item.id + 'f' + index;
      const font = await new FontFace(name, await blob.arrayBuffer()).load();
      if (!valid()) return;
      document.fonts.add(font);
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 148;
      const ctx = canvas.getContext('2d');
      ctx.font = '78px ' + name;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.name, 320, 74, 610);
      document.fonts.delete(font);
      const image = await new Promise((resolve) => canvas.toBlob(resolve));
      if (!image || !valid()) return;
      if (item.url) URL.revokeObjectURL(item.url);
      item.url = URL.createObjectURL(image);
      if (target()) {
        const preview = new Image();
        preview.alt = '';
        preview.src = item.url;
        target().replaceChildren(preview);
      }
    } catch {
      if (valid() && target()) target().textContent = 'Aa';
    }
  }
  function variants(item) {
    if (item.kind !== 'fonts' || !(item.faces?.length > 1)) return '';
    const active = item.faceIndex ?? defaultIndex(item.faces);
    const options = item.faces.map((face, i) => {
      const label = face.variant || face.weight + ' ' + face.style;
      return `<option value="${i}" ${active === i ? 'selected' : ''}>${escape(pretty(String(label)))}</option>`;
    });
    return `<select data-catalog-variant aria-label="Font variant">${options.join('')}</select>`;
  }
  host.addEventListener('change', (event) => {
    if (!event.target.matches('[data-catalog-variant]')) return;
    const item = catalog.rows.find((a) => a.id === lib.chosen);
    if (item) void showVariant(item, event.target.selectedIndex);
  });
  async function use() {
    const item = catalog.rows.find((a) => a.id === lib.chosen);
    if (!item || catalog.notice) return;
    const rev = generation,
      signal = controller.signal;
    const faces = item.faces || [],
      font = item.kind === 'fonts' || item.fontFile;
    const face = faces[item.faceIndex ?? defaultIndex(faces)];
    const path = face?.fileUrl || item.contentUrl;
    catalog.notice = loader('Loading ' + escape(item.name) + '…');
    refresh();
    try {
      if (!path) throw Error('No file is available for this item.');
      const data = face ? await faceData(item, face) : await (await get(path, signal)).blob();
      if (rev !== generation || !active()) return;
      const name = faces.length > 1 && face?.variant ? item.name + ' ' + pretty(face.variant) : item.name;
      const record = {
        kind: font ? 'fonts' : 'graphics',
        id: 'user' + crypto.getRandomValues(new Uint32Array(2)).join(''),
        data,
        name,
      };
      const entry = await registerImport(record);
      if (!entry) throw Error('Could not load this asset.');
      if (rev !== generation || !active()) return;
      entry.source = 'mbs';
      entry.style = 'mbs-assets';
      entry.session = true;
      applyEntry(entry);
      if (faces.length > 1 && current()?.type === 'text') current().bold = false;
      render();
      persist();
    } catch (e) {
      if (rev === generation && active()) {
        lib.message =
          e.name === 'EncodingError' ? 'This file could not be displayed. Choose a different asset.' : message(e);
      }
    } finally {
      if (rev === generation) {
        delete catalog.notice;
        refresh();
      }
    }
  }
  async function run(action) {
    if (action === 'add') {
      await use();
      return;
    }
    if (action === 'retry') {
      key = '';
      refresh();
      return;
    }
    if (action === 'disconnect') {
      token = '';
      problem = '';
      reset();
      mbs.live = false;
      resetCatalog();
      lib.query = '';
      render();
      return;
    }
    if (action !== 'connect' || connecting) return;
    const access = $('[data-token]').value.trim();
    reset();
    const rev = generation;
    problem = '';
    connecting = true;
    render();
    try {
      await get('/v1/assets?pageSize=1', controller.signal, access).then((r) => r.json());
      if (generation !== rev || !mbs.panel || page !== 'library') return;
      token = access;
      mbs.live = true;
      resetCatalog();
      lib.query = '';
      render();
    } catch (e) {
      if (generation === rev) problem = message(e);
    } finally {
      if (generation === rev) {
        connecting = false;
        if (page === 'library') render();
      }
    }
  }
  return { settings, card, results, run, reset, pretty, variants };
}
