// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  appendHits,
  applyFontContent,
  assetKey,
  createAssetRegistry,
  createEditorStore,
  createMemoryAssetSource,
  createSearchRunner,
  defaultDocument,
  graphicAspect,
  insertGraphic,
  itemActions,
  resultSummary,
  searchAssetSources,
  skippedNote,
  sourceFilterOptions,
  templateDocument,
  forgetUnreachable,
  isUnreachable,
  markUnreachable,
  type AssetKind,
  type AssetSource,
  type MemoryAssetEntry,
} from '../src/index.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20"/></svg>';
const resource = (name = 'logo.svg') => ({
  id: 'r-' + name,
  name,
  mimeType: 'image/svg+xml',
  sha256: 'a'.repeat(64),
  data: btoa(svg),
});
const entry = (
  source: string,
  id: string,
  title: string,
  kind: AssetKind = 'graphic',
  account = '',
): MemoryAssetEntry => ({
  item: { key: assetKey(source, account, id), kind, title },
  content: { kind: 'graphic', resource: resource(`${title}.svg`) },
});

function fixture() {
  const browser = createMemoryAssetSource({
    id: 'browser',
    kind: 'browser',
    label: 'This browser',
    actions: ['search', 'insert', 'delete'],
    entries: [entry('browser', 'logo', 'Local logo'), entry('browser', 'tag', 'Price tag', 'template')],
  });
  const library = createMemoryAssetSource({
    id: 'library',
    kind: 'library',
    label: 'MakersBrain library',
    actions: ['search', 'insert', 'save-offline'],
    entries: [
      entry('library', 'logo', 'Library logo'),
      ...Array.from({ length: 5 }, (_, i) => entry('library', `s${i}`, `Shape ${i}`)),
    ],
  });
  const drive = createMemoryAssetSource({
    id: 'drive',
    kind: 'drive',
    label: 'My Drive (sam@example.test)',
    account: 'sam@example.test',
    connected: false,
    connectable: true,
    entries: [entry('drive', 'logo', 'Drive logo', 'graphic', 'sam@example.test')],
  });
  const broken = createMemoryAssetSource({
    id: 'icons',
    kind: 'external',
    label: 'Open icon set',
    fail: 'The catalog did not answer.',
    entries: [entry('icons', 'logo', 'Icon logo')],
  });
  return { browser, library, drive, broken, registry: createAssetRegistry([browser, library, drive, broken]) };
}

describe('asset chooser search', () => {
  it('keeps identical item ids from different sources apart', async () => {
    const { registry, drive } = fixture();
    await drive.connect?.();
    const result = await searchAssetSources(registry, { kind: 'graphic', query: 'logo' });
    expect(result.hits.map((hit) => hit.item.key)).toEqual([
      'browser::logo',
      'library::logo',
      'drive:sam@example.test:logo',
    ]);
    expect(result.hits.map((hit) => hit.source.id)).toEqual(['browser', 'library', 'drive']);
    expect(registry.get('drive:sam@example.test:logo')).toBe(drive);
    expect(registry.get('drive:other@example.test:logo')).toBeUndefined();
  });

  it('skips disconnected sources, names them, and reports a failing source without losing the others', async () => {
    const { registry, drive } = fixture();
    const result = await searchAssetSources(registry, { kind: 'graphic' });
    expect(result.skipped).toEqual([drive]);
    expect(drive.searches).toBe(0);
    expect(skippedNote(result.skipped)).toBe('Skipped: My Drive (sam@example.test).');
    expect(result.failed).toEqual([expect.objectContaining({ message: 'The catalog did not answer.' })]);
    expect(result.hits).toHaveLength(7);
  });

  it('filters by source kind and asset kind', async () => {
    const { registry } = fixture();
    const library = await searchAssetSources(registry, { kind: 'graphic', filter: 'library' });
    expect(library.hits.every((hit) => hit.source.kind === 'library')).toBe(true);
    expect(library.failed).toEqual([]);
    const templates = await searchAssetSources(registry, { kind: 'template' });
    expect(templates.hits.map((hit) => hit.item.title)).toEqual(['Price tag']);
    expect(templates.failed).toEqual([]);
  });

  it('pages each source with its own cursor and drops duplicates', async () => {
    const { registry } = fixture();
    const first = await searchAssetSources(registry, { kind: 'graphic', filter: 'library', pageSize: 4 });
    expect(first.hits).toHaveLength(4);
    expect(first.total).toBe(6);
    expect(first.next).toEqual({ 'library:': '4' });
    const more = await searchAssetSources(registry, {
      kind: 'graphic',
      filter: 'library',
      pageSize: 4,
      cursors: first.next,
    });
    const all = appendHits(first.hits, [...more.hits, first.hits[0]]);
    expect(all).toHaveLength(6);
    expect(more.next).toEqual({});
  });

  it('aborts a replaced search', async () => {
    const slow = createMemoryAssetSource({
      id: 'library',
      kind: 'library',
      label: 'Slow',
      delay: 50,
      entries: [entry('library', 'a', 'A')],
    });
    const registry = createAssetRegistry([slow]);
    const runner = createSearchRunner();
    const stale = searchAssetSources(registry, { kind: 'graphic', signal: runner.start() });
    const fresh = searchAssetSources(registry, { kind: 'graphic', signal: runner.start() });
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect((await fresh).hits).toHaveLength(1);
  });

  it('lists fast sources first, times out a hanging one and leaves out excluded ones', async () => {
    const { browser, library, broken } = fixture();
    const hanging: AssetSource = { ...library, search: () => new Promise(() => {}) };
    const registry = createAssetRegistry([browser, hanging, broken]);
    const progress: string[][] = [];
    const result = await searchAssetSources(registry, {
      kind: 'graphic',
      timeout: 30,
      exclude: (source) => source === broken,
      onProgress: (partial) => progress.push(partial.hits.map((hit) => hit.item.title)),
    });
    expect(progress[0]).toEqual(['Local logo']);
    expect(result.hits.map((hit) => hit.item.title)).toEqual(['Local logo']);
    expect(result.failed).toEqual([{ source: hanging, message: 'It did not answer in time.' }]);
    expect(result.excluded).toEqual([broken]);
    expect(result.pending).toEqual([]);
  });

  it('remembers unreachable sources until they are retried', () => {
    const { broken, browser } = fixture();
    markUnreachable(broken, 'Down');
    expect(isUnreachable(broken)).toBe(true);
    expect(isUnreachable(browser)).toBe(false);
    forgetUnreachable([broken]);
    expect(isUnreachable(broken)).toBe(false);
  });

  it('offers only the actions a source declares and supports', async () => {
    const { registry } = fixture();
    const { hits } = await searchAssetSources(registry, { kind: 'graphic', query: 'logo' });
    const [local, catalog] = hits;
    expect(itemActions(local)).toEqual({ insert: true, saveOffline: false, remove: true, favorite: false });
    expect(itemActions(catalog)).toEqual({ insert: true, saveOffline: true, remove: false, favorite: false });
  });

  it('lists Team assets only when a team source exists, with connection states', () => {
    const { browser, drive } = fixture();
    expect(sourceFilterOptions([browser, drive]).map((option) => option.id)).toEqual([
      'all',
      'browser',
      'drive',
      'library',
      'external',
    ]);
    expect(sourceFilterOptions([browser, drive]).find((option) => option.id === 'drive')?.state).toBe('Not connected');
    const team = createMemoryAssetSource({ id: 'team', kind: 'team', label: 'Workshop', entries: [] });
    expect(sourceFilterOptions([browser, team]).map((option) => option.id)).toContain('team');
  });

  it('summarises counts and queries', () => {
    expect(resultSummary(1, '', 'all')).toBe('1 item.');
    expect(resultSummary(3, 'logo', 'all')).toBe('3 matches in all available sources.');
    expect(resultSummary(24, 'x', 'library', 30)).toBe('24 of 30 matches in MakersBrain library.');
  });
});

describe('asset chooser insertion', () => {
  it('reads a graphic aspect from an SVG view box', async () => {
    expect(await graphicAspect(resource())).toBe(2);
  });

  it('places a graphic inside the label and selects it', async () => {
    const editor = createEditorStore(defaultDocument());
    const placed = await insertGraphic(editor, resource());
    expect(placed?.type).toBe('svg');
    expect(editor.selection.has(placed!.id)).toBe(true);
    expect(placed!.transform.width / placed!.transform.height).toBeCloseTo(2);
    expect(placed!.transform.x + placed!.transform.width).toBeLessThanOrEqual(50);
    expect(editor.document.resources).toHaveLength(1);
    // The same resource twice keeps two distinct resources.
    await insertGraphic(editor, resource());
    expect(new Set(editor.document.resources.map((item) => item.id)).size).toBe(2);
  });

  it('applies a font to the selected text, or adds a text box set in it', () => {
    const editor = createEditorStore(defaultDocument());
    const face = { ...resource('Lato.ttf'), mimeType: 'font/ttf', sha256: 'b'.repeat(64) };
    const first = applyFontContent(editor, { kind: 'font', family: 'Lato', resources: [face] });
    expect(first.applied).toBe(0);
    const text = editor.document.elements.find((element) => element.id === first.added);
    expect(text).toMatchObject({ type: 'text', text: 'Lato', fontFamily: 'Lato', fontResourceId: face.id });
    editor.select([first.added!]);
    const again = applyFontContent(editor, { kind: 'font', family: 'Lato', resources: [face] });
    expect(again.applied).toBe(1);
    expect(editor.document.fonts).toHaveLength(1);
  });

  it('opens a template as an independent copy', () => {
    const source = defaultDocument();
    const copy = templateDocument(source, 'Price tag');
    expect(copy.id).not.toBe(source.id);
    expect(copy.title).toBe('Price tag');
    expect(copy.media).toEqual(source.media);
  });
});
