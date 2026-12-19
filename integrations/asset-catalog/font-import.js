/* exported importControls, setupImports */
// The page stores metadata and a bitmap locally. Never persist font binaries.
const byDigest = new Map(data.fonts.map((row) => [row.sha256, row]));
const reviews = new Set(byDigest.keys());
let database;
function notifyImport(message) {
  el('notice').hidden = false;
  el('notice').textContent = message;
}
function attachLocal(row, filename) {
  if (!row.sources.some((s) => s.provider === 'local' && s.name === filename))
    row.sources.push({ provider: 'local', name: filename });
}
function insert(row) {
  byDigest.set(row.sha256, row);
  data.fonts.unshift(row);
}
async function remember(row) {
  if (!database) return false;
  try {
    const local = row.sources.filter((s) => s.provider === 'local');
    const tx = database.transaction('imports', 'readwrite');
    const store = tx.objectStore('imports');
    if (!local.length) store.delete(row.sha256);
    else if (reviews.has(row.sha256)) store.put({ sha256: row.sha256, sources: local });
    else store.put(row);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = reject;
    });
    return true;
  } catch {
    return false;
  }
}
async function restore() {
  database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('makersbrain-font-catalog', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('imports', { keyPath: 'sha256' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = reject;
  });
  const saved = await new Promise((resolve, reject) => {
    const request = database.transaction('imports').objectStore('imports').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = reject;
  });
  for (const row of saved) {
    const known = byDigest.get(row.sha256);
    if (known) for (const source of row.sources) attachLocal(known, source.name);
    else if (row.name) insert(row);
  }
  refresh();
  show();
}
function importControls(row, container) {
  if (!reviews.has(row.sha256)) {
    if (row.origin === 'suggested')
      container.append(
        make('p', 'detail-note dim', 'Suggested by visual similarity. Closest reviewed font is ' + row.nearest + '.'),
      );
    const controls = make('details');
    controls.open = row.origin === 'pending';
    controls.append(make('summary', '', 'Review or edit tags'));
    const inputs = make('div', 'edit');
    const fields = {};
    for (const [key, label] of [
      ['style', 'Style'],
      ['traits', 'Traits, separated by commas'],
      ['uses', 'Uses, separated by commas'],
    ]) {
      const group = make('label', '', label);
      const input = make('input');
      input.value = key === 'style' ? (row.style === 'unclassified' ? '' : row.style) : row[key].join(', ');
      input.maxLength = 200;
      fields[key] = input;
      group.append(input);
      inputs.append(group);
    }
    const save = make('button', 'primary', 'Save tags');
    const error = make('p', 'error');
    save.onclick = async () => {
      const values = (key) => [
        ...new Set(
          fields[key].value
            .toLowerCase()
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ];
      const style = values('style'),
        traits = values('traits'),
        uses = values('uses');
      if (style.length !== 1 || !traits.length || !uses.length) {
        error.textContent = 'Enter one style, at least one trait and one use.';
        return;
      }
      Object.assign(row, { style: style[0], traits, uses, origin: 'confirmed', notes: '' });
      const saved = await remember(row);
      notifyImport(saved ? 'Tags saved in this browser.' : 'Storage unavailable. Tags will last for this session.');
      refresh();
      show();
      el('details').close();
    };
    inputs.append(save, error);
    controls.append(inputs);
    container.append(controls);
  }
  const remove = make('button', 'reset', 'Remove from My imports');
  remove.onclick = async () => {
    row.sources = row.sources.filter((s) => s.provider !== 'local');
    if (!reviews.has(row.sha256)) {
      byDigest.delete(row.sha256);
      data.fonts.splice(data.fonts.indexOf(row), 1);
    }
    const saved = await remember(row);
    el('details').close();
    notifyImport(saved ? 'Removed from My imports.' : 'Storage unavailable. Removed for this session.');
    refresh();
    show();
  };
  container.append(remove);
}

function classify(result, filename) {
  const known = byDigest.get(result.sha256);
  if (known) return known;
  const match = fontSimilarity.suggest(result.vector, data.fonts);
  return {
    sha256: result.sha256,
    chromium: result.chromium,
    name: filename.replace(/\.[^.]+$/, '') || filename,
    preview: result.preview,
    asset_ids: [],
    sources: [],
    origin: match ? 'suggested' : 'pending',
    ...(match || {
      style: 'unclassified',
      traits: [],
      uses: [],
      notes: 'Could not measure the comparison letters. Add tags manually.',
    }),
  };
}

async function addFonts(files) {
  let added = 0,
    matched = 0,
    persisted = true;
  const failed = [];
  for (const file of files) {
    notifyImport('Checking ' + file.name);
    try {
      const result = await fontSimilarity.inspect(file, 'Aa Label Joy 123');
      if (result.chromium === 'rejected' && !byDigest.has(result.sha256)) throw new Error('Unsupported font');
      const row = classify(result, file.name);
      if (byDigest.has(result.sha256)) matched++;
      else {
        insert(row);
        added++;
      }
      attachLocal(row, file.name);
      if (!(await remember(row))) persisted = false;
    } catch {
      failed.push(file.name);
    }
  }
  refresh();
  if (added + matched) {
    reset('local');
    el('status').value = 'all';
    show();
  }
  notifyImport(
    [
      added + ' new',
      matched + ' already indexed',
      failed.length ? 'Could not load ' + failed.join(', ') : '',
      persisted ? '' : 'Storage unavailable. Changes will last for this session.',
    ]
      .filter(Boolean)
      .join(' · '),
  );
}

async function setupImports() {
  const button = el('import'),
    input = el('files');
  button.disabled = true;
  try {
    await restore();
  } catch {
    notifyImport('Storage unavailable. Imports will last for this session.');
  }
  button.onclick = () => input.click();
  input.onchange = async () => {
    button.disabled = true;
    try {
      await addFonts(Array.from(input.files));
    } finally {
      input.value = '';
      button.disabled = false;
    }
  };
  button.disabled = false;
}
