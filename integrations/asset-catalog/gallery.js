const library = Boolean(data.providers);
const providers = { ...data.providers, local: 'My imports' };
const filters = ['query', 'provider', 'style', 'traits', 'uses', 'status', 'google', 'minimum'];
const make = (tag, cls = '', text = '') => {
  const a = document.createElement(tag);
  a.className = cls;
  a.textContent = text;
  return a;
};
const collectionNames = (row) => [...new Set((row.sources || []).map((s) => providers[s.provider]))];
const googleTags = (row) => row.sources?.find((s) => s.provider === 'google')?.google_tags || [];
const origins = { suggested: 'Suggested', confirmed: 'Your tags', metadata: 'Metadata only', pending: 'Needs review' };
const labels = { style: 'All styles', traits: 'All traits', uses: 'All uses' };
const index = new WeakMap();
function options(id, pairs) {
  const element = el(id),
    before = element.value;
  element.replaceChildren(...pairs.map(([value, name]) => new Option(name, value)));
  if (pairs.some(([value]) => value === before)) element.value = before;
}

function refresh() {
  const fonts = data.fonts;
  const count = fonts.length;
  const loaded = fonts.filter((row) => row.chromium === 'loaded').length;
  options('status', [
    ['loaded', (library ? 'Browser compatible' : 'Loaded in Chromium') + ' (' + loaded + ')'],
    ['all', 'All fonts (' + count + ')'],
    ['rejected', 'Failed to load (' + (count - loaded) + ')'],
  ]);
  let total = 0;
  for (const [key, label] of Object.entries(labels)) {
    const terms = [...new Set(fonts.flatMap((row) => row[key]))].sort();
    total += terms.length;
    options(key, [['', label], ...terms.map((name) => [name, cap(name)])]);
  }
  if (library) {
    options('provider', [
      ['', 'All collections (' + count + ')'],
      ...Object.entries(providers).map(([k, name]) => [
        k,
        name + ' (' + fonts.filter((row) => row.sources.some((s) => s.provider === k)).length + ')',
      ]),
    ]);
  }
  for (const row of fonts) {
    const tags = [row.style, ...row.traits, ...row.uses];
    const other = (row.sources || []).flatMap((s) => [
      s.name,
      providers[s.provider],
      ...(s.subsets || []),
      ...(s.tags || []),
    ]);
    index.set(
      row,
      fontSearch.index(
        [row.name, ...(row.sources || []).map((s) => s.name)],
        [
          ...tags,
          ...tags.flatMap((t) => (Object.hasOwn(data.aliases, t) ? data.aliases[t] : [])),
          ...other,
          ...row.asset_ids,
          row.weight,
          row.italic ? 'italic' : '',
          row.weight >= 700 ? 'bold' : '',
          row.sha256,
        ],
      ),
    );
  }
  el('overview').textContent =
    count.toLocaleString('en-US') +
    ' distinct fonts · ' +
    total +
    ' tags' +
    (library ? ' · ' + Object.keys(data.providers).length + ' collections' : '');
}
el('omitted').textContent = data.excluded.length + ' image records excluded';
el('reasons').textContent =
  'The following catalog entries contain PNG images. ' + data.excluded.map((r) => r.name).join(', ') + '.';
for (const key of ['business', 'christmas', 'birthday', 'sign', 'wedding', 'kids', 'packaging']) {
  const b = make('button', '', key === 'sign' ? 'Signage' : cap(key));
  b.dataset.use = key;
  b.onclick = () => {
    el('uses').value = el('uses').value === key ? '' : key;
    show();
  };
  el('suggestions').append(b);
}
if (library) {
  for (const id of ['provider', 'import', 'privacy', 'google']) el(id).hidden = false;
  el('extra').hidden = true;
  const more = make('button', '', 'More filters');
  more.id = 'moreFilters';
  more.setAttribute('aria-controls', 'extra');
  more.setAttribute('aria-expanded', 'false');
  more.onclick = () => {
    el('extra').hidden = !el('extra').hidden;
    more.setAttribute('aria-expanded', String(!el('extra').hidden));
  };
  el('suggestions').append(more);
  const paths = [...new Set(data.fonts.flatMap((row) => googleTags(row).map((t) => t.path)))].sort();
  options('google', [['', 'Google tags · All'], ...paths.map((p) => [p, p.slice(1).replaceAll('/', ' / ')])]);
}
function details(row) {
  el('name').textContent = row.name;
  el('facts').textContent = [
    cap(row.style),
    row.weight && 'Weight ' + row.weight,
    row.italic && 'Italic',
    (row.origin === 'suggested' || row.origin === 'confirmed' || row.origin === 'pending' ? 'Browser ' : 'Chromium ') +
      row.chromium,
    origins[row.origin],
  ]
    .filter(Boolean)
    .join(' · ');
  el('large').hidden = !row.preview;
  if (row.preview) el('large').src = img(row);
  const description = el('description');
  description.replaceChildren();
  for (const [title, values] of [
    ['Visual character', row.traits],
    ['Suggested uses', row.uses],
  ]) {
    if (!values.length) continue;
    const tags = make('div', 'tags');
    for (const t of values) tags.append(make('span', '', cap(t)));
    description.append(make('h3', '', title), tags);
  }
  if (library) {
    description.append(make('h3', '', 'Collections'));
    for (const source of row.sources) {
      description.append(make('p', 'dim', providers[source.provider] + ' · ' + source.name));
    }
    const google = row.sources.find((s) => s.provider === 'google');
    if (google) {
      const tags = googleTags(row);
      const scores = make('details');
      scores.append(
        make('summary', '', tags.length ? 'Original Google tags (' + tags.length + ')' : 'No Google tags available'),
      );
      for (const tag of [...tags].sort((a, b) => b.score - a.score)) {
        const line = make('div', 'score');
        line.append(
          make('span', '', tag.path.slice(1).replaceAll('/', ' / ') + (tag.axes ? ' · ' + tag.axes : '')),
          make('strong', '', String(tag.score)),
        );
        scores.append(line);
      }
      scores.open = Boolean(el('google').value);
      description.append(scores);
    }
    if (row.sources.some((s) => s.provider === 'local')) importControls(row, description);
  }
  el('warning').textContent = row.notes || '';
  el('ids').textContent = (row.asset_ids.length ? row.asset_ids.join(' · ') + ' · ' : '') + 'SHA-256 ' + row.sha256;
  el('details').showModal();
  el('details').scrollTop = 0;
}

let items = [],
  visible = 0;
function moreResults() {
  const grid = document.createDocumentFragment();
  for (const row of items.slice(visible, visible + 48)) {
    const b = make('button', 'face'),
      meta = make('span', 'meta'),
      heading = make('span', 'name');
    if (row.preview) {
      const picture = make('img');
      picture.loading = 'lazy';
      picture.width = 720;
      picture.height = 164;
      picture.alt = '';
      picture.src = img(row);
      b.append(picture);
    } else b.append(make('span', 'no-preview', 'No lettering sample'));
    heading.append(make('strong', '', row.name), make('small', '', row.style));
    meta.append(heading, make('span', 'uses', row.uses.join(' · ')));
    if (library) {
      const labels = collectionNames(row);
      if (origins[row.origin]) labels.push(origins[row.origin]);
      if (el('google').value) labels.push('Score ' + score(row));
      meta.append(make('span', 'provider', labels.join(' · ')));
    }
    if (row.chromium === 'rejected' || (row.digit_outlines && row.digit_outlines !== 'complete'))
      meta.append(make('span', 'error', row.chromium === 'rejected' ? 'Browser load failed' : 'Missing numerals'));
    b.append(meta);
    b.onclick = () => details(row);
    grid.append(b);
    visible++;
  }
  el('results').append(grid);
  el('more').hidden = visible >= items.length;
}
function score(row) {
  return Math.max(
    ...googleTags(row)
      .filter((t) => t.path === el('google').value)
      .map((t) => t.score),
  );
}
function show() {
  const { style, traits, uses, status, provider, google, minimum } = Object.fromEntries(
    filters.map((id) => [id, el(id).value]),
  );
  const rank = fontSearch.ranker(el('query').value);
  const scores = new Map();
  function matchesQuery(row) {
    const score = rank(index.get(row));
    if (!Number.isFinite(score)) return false;
    scores.set(row, score);
    return true;
  }
  for (const btn of el('suggestions').querySelectorAll('[data-use]'))
    btn.setAttribute('aria-pressed', btn.dataset.use === uses);
  el('minimum').hidden = !google;
  if (library) {
    const active = Number(Boolean(google)) + Number(status !== 'loaded');
    el('moreFilters').textContent = active ? 'More filters (' + active + ')' : 'More filters';
  }
  items = data.fonts.filter(
    (row) =>
      (status === 'all' || row.chromium === status) &&
      (!provider || row.sources.some((s) => s.provider === provider)) &&
      (!style || row.style === style) &&
      (!traits || row.traits.includes(traits)) &&
      (!uses || row.uses.includes(uses)) &&
      (!google || score(row) >= Number(minimum)) &&
      matchesQuery(row),
  );
  items = fontSearch.ranked(items, scores, (a, b) => (google ? score(b) - score(a) : 0));
  el('count').textContent = items.length
    ? items.length.toLocaleString('en-US') +
      ' ' +
      (library && status === 'loaded' ? 'compatible ' : '') +
      (items.length === 1 ? 'font' : 'fonts')
    : 'No matches. Clear a filter or try a different tag.';
  visible = 0;
  el('results').replaceChildren();
  moreResults();
}
function reset(provider = '') {
  for (const id of filters) if (id !== 'query') el(id).selectedIndex = 0;
  el('query').value = '';
  if (library) el('provider').value = provider;
  show();
}
el('more').onclick = moreResults;
for (const id of filters) el(id).addEventListener('input', show);
el('clear').onclick = () => reset();
refresh();
show();
if (library) setupImports();
