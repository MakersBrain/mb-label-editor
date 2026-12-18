// Load only the metadata on startup. Private faces stay in local stylesheets.
const mbFontPicker = (() => {
  const data = /* PICKER_DATA */ null;
  const DAY = 86400000;
  const GOOGLE_LIST = 'https://api.fontsource.org/v1/fonts?type=google';
  const base = new URL('.', document.currentScript.src);
  const familyKey = fontSearch.compact;
  const reviewedGoogle = new Set();
  const records = new Map();
  const loading = new Map();
  const online = new Map();
  let db,
    entries,
    faces,
    notify,
    updated = 0,
    started = false,
    refreshing,
    lastFailure = 0;

  function add(row, indexed) {
    const { sha, names, style, providers, tags, sample } = row;
    const name = names[0];
    const existing = providers.includes('google') && indexed.get(name);
    const key = existing?.name || 'MB' + sha;
    const entry = existing || { id: 'face' + sha, kind: 'fonts', source: providers[0], name, key };
    if (providers.includes('google')) reviewedGoogle.add(familyKey(name));
    Object.assign(entry, { providers, style, tags, sha, sample, ready: !!existing });
    entry.search = fontSearch.index(names, [style, ...tags, ...providers.map((p) => data.providers[p])]);
    if (!existing) {
      faces[key] = key + ', sans-serif';
      entries.push(entry);
    }
    records.set(entry.id, entry);
  }
  function install(list, families, tags, onChange) {
    entries = list;
    faces = families;
    notify = onChange;
    const builtIn = new Map(list.filter((a) => a.source === 'google').map((a) => [a.name, a]));
    for (const row of data.entries) add(row, builtIn);
    const present = new Set(tags.map((t) => t.label.toLowerCase()));
    const synonyms = { signage: 'sign', handmade: 'craft' };
    for (const tag of tags) {
      const label = tag.label.toLowerCase();
      tag.review = synonyms[label] || label;
    }
    for (const group of ['uses', 'traits']) {
      for (const word of Object.keys(data.vocabulary[group]).sort()) {
        if (present.has(word) || Object.values(synonyms).includes(word)) continue;
        tags.push({
          label: word[0].toUpperCase() + word.slice(1),
          id: fontSearch.compact(word),
          review: word,
          terms: [word, ...(data.aliases[word] || [])],
          ids: [],
        });
      }
    }
    for (const item of list.filter((a) => a.kind === 'fonts')) {
      if (!item.search) item.search = fontSearch.index([item.name], [item.style, 'system font']);
      if (!item.tags) {
        for (const t of tags) if (t.ids.includes(item.id)) item.search.tokens.push(...t.terms);
      }
    }
    for (const tag of tags) {
      if (tag.id === 'shipping') continue;
      tag.ids = tag.ids.filter((id) => !records.has(id));
      for (const item of records.values()) {
        if (item.tags.includes(tag.review)) {
          tag.ids.push(item.id);
          if (tag.id === 'handmade') item.search.tokens.push('handmade');
        }
      }
    }
    for (const id of tags.find((tag) => tag.id === 'shipping')?.ids || []) {
      records.get(id)?.search.tokens.push('shipping');
    }
  }

  function request(req) {
    return new Promise((ok, fail) => {
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
  }
  function matches(list, source, filters, keep, favorite) {
    const rank = fontSearch.ranker(filters.query);
    const scores = new Map();
    const result = [];
    for (const entry of list) {
      if (entry.kind !== 'fonts' || (filters.style !== 'All styles' && filters.style !== entry.style)) continue;
      if (
        !(
          source === 'all' ||
          entry.source === source ||
          entry.providers?.includes(source) ||
          (source === 'local' && entry.source !== 'system' && keep(entry.id)) ||
          (source === 'starred' && favorite(entry.id)) ||
          (source === 'recent' && filters.recent.includes(entry.id))
        )
      )
        continue;
      entry.search ??= fontSearch.index([entry.name], [entry.style, entry.source]);
      const score = rank(entry.search);
      if (!Number.isFinite(score)) continue;
      scores.set(entry, score);
      result.push(entry);
    }
    return fontSearch.ranked(result, scores, (a, b) =>
      source === 'recent' ? filters.recent.indexOf(a.id) - filters.recent.indexOf(b.id) : 0,
    );
  }
  async function get(key) {
    if (db) return request(db.transaction('cache').objectStore('cache').get(key));
  }
  async function put(key, value) {
    if (!db) throw Error('Storage unavailable');
    await new Promise((ok, fail) => {
      const tx = db.transaction('cache', 'readwrite');
      tx.oncomplete = ok;
      tx.onabort = () => fail(tx.error);
      tx.objectStore('cache').put(value, key);
    });
  }
  function validate(rows) {
    if (!Array.isArray(rows) || rows.length < reviewedGoogle.size * 0.8) throw Error('Incomplete Google Fonts list');
    const result = [];
    for (const r of rows) {
      if (
        r.type !== 'google' ||
        !/^[a-z0-9-]+$/.test(r.id) ||
        !/^[a-z0-9-]+$/.test(r.defSubset) ||
        typeof r.family !== 'string' ||
        !r.family.trim() ||
        r.family.length > 180 ||
        !Array.isArray(r.weights)
      )
        continue;
      const weight = r.weights.includes(400) ? 400 : r.weights[0];
      if (!Number.isInteger(weight) || weight < 1 || weight > 1000) continue;
      const style = {
        'sans-serif': 'Sans serif',
        serif: 'Serif',
        display: 'Display',
        handwriting: 'Handwriting',
        monospace: 'Monospace',
        icons: 'Symbols',
      }[r.category];
      if (typeof style !== 'string') continue;
      result.push({ name: r.family, slug: r.id, subset: r.defSubset, style, weight, modified: r.lastModified });
    }
    if (new Set(result.map((r) => r.slug)).size < reviewedGoogle.size * 0.8) throw Error('Invalid Google Fonts list');
    return result;
  }

  function merge(snapshot) {
    updated = snapshot.updated;
    const active = new Set();
    for (const r of snapshot.rows) {
      if (reviewedGoogle.has(familyKey(r.name))) continue;
      const id = 'google' + r.slug.replaceAll('x', 'xx').replaceAll('-', 'xz');
      active.add(id);
      const old = online.get(id);
      if (old && old.modified === r.modified) continue;
      const key = 'MB' + id;
      const entry = old || { id, kind: 'fonts', key, source: 'google', providers: ['google'], remote: true };
      Object.assign(entry, r, {
        search: fontSearch.index([r.name], [r.style, 'Google Fonts', r.subset]),
        tags: [],
        ready: false,
      });
      faces[key] = key + ', sans-serif';
      if (!old) entries.push(entry);
      online.set(id, entry);
      records.set(id, entry);
    }
    for (const [id, entry] of online) {
      if (!active.has(id) && !entry.ready && !entry.saved) {
        entries.splice(entries.indexOf(entry), 1);
        online.delete(id);
        records.delete(id);
      }
    }
    notify();
  }
  async function refresh() {
    if (refreshing) return refreshing;
    const update = async () => {
      try {
        const cached = await get('google').catch(() => null);
        if (cached?.updated > updated && Array.isArray(cached.rows)) merge(cached);
        if (Date.now() - updated < DAY || Date.now() - lastFailure < 3600000) return;
        const response = await fetch(GOOGLE_LIST, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(12000),
        });
        if (!response.ok) throw Error('Could not update Google Fonts');
        const snapshot = { rows: validate(await response.json()), updated: Date.now() };
        await put('google', snapshot).catch(() => {});
        lastFailure = 0;
        merge(snapshot);
      } catch {
        lastFailure = Date.now();
        notify();
      }
    };
    // A second tab rechecks the shared cache after the first tab finishes.
    refreshing = db && navigator.locks ? navigator.locks.request('mb-font-list', update) : update();
    try {
      await refreshing;
    } finally {
      refreshing = null;
    }
  }
  async function start() {
    if (started) return;
    started = true;
    try {
      const open = indexedDB.open('mb.single-inspector.google', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('cache');
      db = await request(open);
    } catch {}
    const check = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', () => {
      lastFailure = 0;
      check();
    });
    setInterval(check, 3600000);
    await refresh();
  }
  function status() {
    const count = reviewedGoogle.size + online.size;
    return (
      count.toLocaleString('en-US') +
      ' Google families · ' +
      (updated ? 'Updated ' + new Date(updated).toLocaleDateString() : 'Local catalog') +
      (lastFailure ? ' · Refresh unavailable' : '') +
      '. Checks daily while open.'
    );
  }

  function localFace(entry) {
    return new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL('faces/' + entry.sha + '.css', base).href;
      const failed = () => {
        link.remove();
        reject(Error('Font file unavailable'));
      };
      link.onerror = failed;
      link.onload = async () => {
        try {
          const matches = await document.fonts.load('400 28px ' + entry.key);
          if (!matches.length) return failed();
          resolve();
        } catch {
          failed();
        }
      };
      document.head.append(link);
    });
  }
  const assetKey = (entry) => 'file:' + entry.id + ':' + entry.modified;
  async function remoteFace(entry) {
    let bytes = await get(assetKey(entry)).catch(() => null);
    if (!bytes) {
      const url =
        'https://cdn.jsdelivr.net/fontsource/fonts/' +
        entry.slug +
        '@latest/' +
        entry.subset +
        '-' +
        entry.weight +
        '-normal.woff2';
      const response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error('Font download failed');
      bytes = await response.arrayBuffer();
    }
    const face = await new FontFace(entry.key, bytes).load();
    if (entry.face) document.fonts.delete(entry.face);
    document.fonts.add(face);
    entry.face = face;
    entry.bytes = bytes;
  }
  function load(entry) {
    if (entry.ready) return Promise.resolve();
    if (!loading.has(entry.id)) {
      const pending = entry.remote ? remoteFace(entry) : localFace(entry);
      loading.set(
        entry.id,
        pending
          .then(() => {
            entry.ready = true;
          })
          .finally(() => loading.delete(entry.id)),
      );
    }
    return loading.get(entry.id);
  }
  async function save(entry) {
    await load(entry);
    if (entry.remote) {
      await put(assetKey(entry), entry.bytes);
      entry.saved = true;
    }
  }
  let pendingPreviews;
  function previews(host, keep) {
    clearTimeout(pendingPreviews);
    pendingPreviews = setTimeout(() => previewVisible(host, keep), 100);
  }
  function previewVisible(host, keep) {
    for (const node of host.querySelectorAll('[data-font-preview]')) {
      const entry = records.get(node.dataset.fontPreview);
      if (!entry) continue;
      if (entry.remote && !entry.ready && !keep(entry.id)) continue;
      load(entry)
        .then(() => {
          node.dataset.loaded = 'yes';
        })
        .catch(() => {
          node.dataset.loaded = 'error';
        });
    }
  }
  return { install, matches, load, save, previews, start, status, providers: data.providers };
})();
