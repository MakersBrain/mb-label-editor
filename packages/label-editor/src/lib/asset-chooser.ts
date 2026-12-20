// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The Assets chooser's logic, kept apart from its markup: which sources a search asks, which it skips,
 * how pages from several sources merge, and which actions an item offers.
 */
import type { AssetItem, AssetKind, AssetSource, AssetSourceKind, AssetSourceRegistry } from './asset-sources/types.js';

export type SourceFilter = 'all' | AssetSourceKind;

export const assetKindLabels: Record<AssetKind, string> = {
  graphic: 'Graphics',
  font: 'Fonts',
  template: 'Templates',
};
export const sourceKindLabels: Record<AssetSourceKind, string> = {
  browser: 'This browser',
  drive: 'My Drive',
  library: 'MakersBrain library',
  external: 'External sources',
  team: 'Team assets',
};
export const searchPlaceholders: Record<AssetKind, string> = {
  graphic: 'Search logos, icons and artwork',
  font: 'Search fonts by name or style',
  template: 'Search templates',
};

/** Identifies one source instance: two Drive accounts are two sources. */
export const sourceId = (source: Pick<AssetSource, 'id' | 'account'>) => `${source.id}:${source.account}`;

export interface SourceFilterOption {
  id: SourceFilter;
  label: string;
  /** Connection state, such as "Not connected", shown under the label. */
  state?: string;
}

/** All sources, the four standard groups, and Team assets only when a team source exists. */
export function sourceFilterOptions(sources: readonly AssetSource[]): SourceFilterOption[] {
  const groups: AssetSourceKind[] = ['browser', 'drive', 'library', 'external'];
  if (sources.some((source) => source.kind === 'team')) groups.push('team');
  return [
    { id: 'all', label: 'All sources' },
    ...groups.map((kind) => {
      const members = sources.filter((source) => source.kind === kind);
      const state = !members.length
        ? 'Not set up'
        : members.every((source) => !source.connected())
          ? 'Not connected'
          : undefined;
      return { id: kind, label: sourceKindLabels[kind], ...(state ? { state } : {}) };
    }),
  ];
}

/** Sources that hold this kind of asset and pass the filter, connected or not. */
export function candidateSources(registry: AssetSourceRegistry, kind: AssetKind, filter: SourceFilter) {
  return registry
    .sources()
    .filter((source) => source.kinds.includes(kind) && (filter === 'all' || source.kind === filter));
}

export interface AssetHit {
  item: AssetItem;
  /** The source that answered with the item; inserting asks the same source to load it. */
  source: AssetSource;
}
export interface SourceFailure {
  source: AssetSource;
  message: string;
}
export interface AssetSearchResult {
  hits: AssetHit[];
  /** Disconnected sources the search did not ask. */
  skipped: AssetSource[];
  failed: SourceFailure[];
  /** Cursor for each source with more pages, by `sourceId`. */
  next: Record<string, string>;
  /** Sum of the totals the sources reported, when every asked source reported one. */
  total?: number;
}

export interface AssetSearchRequest {
  kind: AssetKind;
  query?: string;
  filter?: SourceFilter;
  pageSize?: number;
  /** For the next page: only sources with a cursor are asked again. */
  cursors?: Record<string, string>;
  signal?: AbortSignal;
}

export const isAbort = (error: unknown) =>
  (error instanceof DOMException || error instanceof Error) && error.name === 'AbortError';

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Asks every connected candidate source at once. A failing source is reported and the others still answer.
 * An aborted search rejects with the abort reason, so a newer search never sees stale hits.
 */
export async function searchAssetSources(
  registry: AssetSourceRegistry,
  request: AssetSearchRequest,
): Promise<AssetSearchResult> {
  const { kind, query = '', filter = 'all', pageSize = 24, cursors, signal } = request;
  let candidates = candidateSources(registry, kind, filter);
  if (cursors) candidates = candidates.filter((source) => cursors[sourceId(source)] !== undefined);
  const skipped = candidates.filter((source) => !source.connected());
  const asked = candidates.filter((source) => source.connected());
  const answers = await Promise.allSettled(
    asked.map((source) =>
      source.search({
        kind,
        query: query.trim() || undefined,
        pageSize,
        signal,
        ...(cursors ? { cursor: cursors[sourceId(source)] } : {}),
      }),
    ),
  );
  if (signal?.aborted) throw signal.reason ?? new DOMException('The search was replaced.', 'AbortError');
  const hits: AssetHit[] = [];
  const seen = new Set<string>();
  const failed: SourceFailure[] = [];
  const next: Record<string, string> = {};
  let total: number | undefined = 0;
  answers.forEach((answer, index) => {
    const source = asked[index];
    if (answer.status === 'rejected') {
      if (isAbort(answer.reason)) return;
      failed.push({ source, message: errorMessage(answer.reason) });
      return;
    }
    const page = answer.value;
    if (page.next !== undefined) next[sourceId(source)] = page.next;
    total = total !== undefined && page.total !== undefined ? total + page.total : undefined;
    for (const item of page.items) {
      if (item.kind !== kind || seen.has(item.key)) continue;
      seen.add(item.key);
      hits.push({ item, source });
    }
  });
  return { hits, skipped, failed, next, ...(total !== undefined && !cursors ? { total } : {}) };
}

/** Appends a further page, dropping items already listed. */
export function appendHits(current: readonly AssetHit[], more: readonly AssetHit[]): AssetHit[] {
  const seen = new Set(current.map((hit) => hit.item.key));
  return [...current, ...more.filter((hit) => !seen.has(hit.item.key))];
}

/** "Skipped: My Drive (ann@example.com)." for disconnected sources, or an empty string. */
export function skippedNote(skipped: readonly AssetSource[]) {
  return skipped.length ? `Skipped: ${skipped.map((source) => source.label).join(', ')}.` : '';
}

export interface ItemActions {
  insert: boolean;
  saveOffline: boolean;
  remove: boolean;
}
/** Only actions the source declares for the item and can carry out. */
export function itemActions({ item, source }: AssetHit): ItemActions {
  const declared = source.actions(item);
  return {
    insert: declared.includes('insert'),
    saveOffline: declared.includes('save-offline') && !!source.saveOffline && !item.offline,
    remove: declared.includes('delete') && !!source.remove,
  };
}

/** The status line: count, then what the search could not reach. */
export function resultSummary(count: number, query: string, filter: SourceFilter, total?: number) {
  const where = filter === 'all' ? 'all available sources' : sourceKindLabels[filter];
  const shown = total !== undefined && total > count ? `${count} of ${total}` : String(count);
  const plural = (total ?? count) === 1;
  return query.trim()
    ? `${shown} ${plural ? 'match' : 'matches'} in ${where}.`
    : `${shown} ${plural ? 'item' : 'items'}.`;
}

/** One search at a time: starting a new one aborts the previous. */
export function createSearchRunner() {
  let controller: AbortController | undefined;
  return {
    start() {
      controller?.abort(new DOMException('The search was replaced.', 'AbortError'));
      controller = new AbortController();
      return controller.signal;
    },
    cancel() {
      controller?.abort(new DOMException('The search was cancelled.', 'AbortError'));
      controller = undefined;
    },
  };
}
