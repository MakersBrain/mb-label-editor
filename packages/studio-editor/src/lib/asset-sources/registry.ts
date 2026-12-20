// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Resource } from '../../model/model.js';
import {
  parseAssetKey,
  type AssetKey,
  type AssetPage,
  type AssetSearch,
  type AssetSource,
  type AssetSourceRegistry,
} from './types.js';

/** Identifies one source instance: two Drive accounts or two external connections share an id, not an account. */
export const sourceId = (source: Pick<AssetSource, 'id' | 'account'>) => `${source.id}:${source.account}`;

export interface MutableAssetSourceRegistry extends AssetSourceRegistry {
  /** Adds a source, replacing an earlier one with the same id and account. */
  add(source: AssetSource): void;
  remove(source: AssetSource): void;
}

/**
 * Sources are looked up when asked, so a source whose account changes (Drive after sign-in) still answers its
 * own keys. Pass a function to derive the list from host state, or an array to manage it with add and remove.
 */
export function createAssetSourceRegistry(
  initial: readonly AssetSource[] | (() => readonly AssetSource[]) = [],
): MutableAssetSourceRegistry {
  const dynamic = typeof initial === 'function' ? initial : undefined;
  let list: AssetSource[] = dynamic ? [] : [...(initial as readonly AssetSource[])];
  const all = () => (dynamic ? [...dynamic(), ...list] : list);
  return {
    sources: () => all(),
    get(key: AssetKey) {
      const parsed = parseAssetKey(key);
      if (!parsed) return undefined;
      return all().find((source) => source.id === parsed.source && source.account === parsed.account);
    },
    add(source) {
      list = [...list.filter((item) => sourceId(item) !== sourceId(source)), source];
    },
    remove(source) {
      list = list.filter((item) => item !== source);
    },
  };
}

export interface SourceSearchResult {
  source: AssetSource;
  page: AssetPage;
}
export interface SourceSearchFailure {
  source: AssetSource;
  label: string;
  error: unknown;
}
export interface SourcesSearchResult {
  /** One page per searched source, in registry order. */
  results: SourceSearchResult[];
  /** Labels of disconnected sources that hold the requested kind and were not searched. */
  skipped: string[];
  /** The same disconnected sources, so a caller can offer to connect them. */
  skippedSources: AssetSource[];
  failed: SourceSearchFailure[];
}
export interface SourcesSearch extends Omit<AssetSearch, 'cursor'> {
  /** Next-page cursors by `sourceId(source)`; a source without one starts at its first page. */
  cursors?: Readonly<Record<string, string | undefined>>;
  /** Restricts the search, e.g. to the sources ticked in the chooser's filter. */
  include?: (source: AssetSource) => boolean;
}

/**
 * Searches every connected source holding `search.kind` in parallel. Disconnected sources are named in
 * `skipped`, and a source that throws is named in `failed` without hiding the others. Throws only when the
 * caller's signal aborts, so a stale search never reports partial results.
 */
export async function searchSources(
  registry: AssetSourceRegistry,
  search: SourcesSearch,
): Promise<SourcesSearchResult> {
  const { cursors, include, ...options } = search;
  const candidates = registry
    .sources()
    .filter((source) => source.kinds.includes(search.kind) && (!include || include(source)));
  const skippedSources: AssetSource[] = [];
  const connected: AssetSource[] = [];
  for (const source of candidates) {
    let ready = false;
    try {
      ready = source.connected();
    } catch {
      /* a source that cannot report its state counts as disconnected */
    }
    if (ready) connected.push(source);
    else skippedSources.push(source);
  }
  const settled = await Promise.allSettled(
    connected.map((source) => source.search({ ...options, cursor: cursors?.[sourceId(source)] })),
  );
  search.signal?.throwIfAborted();
  const results: SourceSearchResult[] = [];
  const failed: SourceSearchFailure[] = [];
  settled.forEach((outcome, index) => {
    const source = connected[index];
    if (outcome.status === 'fulfilled') results.push({ source, page: outcome.value });
    else failed.push({ source, label: source.label, error: outcome.reason });
  });
  return { results, skipped: skippedSources.map((source) => source.label), skippedSources, failed };
}

/** Pages an in-memory list; the cursor is the next offset. */
export function pageItems<T>(items: readonly T[], search: Pick<AssetSearch, 'cursor' | 'pageSize'>) {
  const size = Math.max(1, Math.floor(search.pageSize ?? 48));
  const start = Math.max(0, Number.parseInt(search.cursor ?? '0', 10) || 0);
  const end = start + size;
  return {
    items: items.slice(start, end),
    total: items.length,
    ...(end < items.length ? { next: String(end) } : {}),
  };
}

/** Case-insensitive match on any of the given texts; an empty query matches everything. */
export function matchesQuery(query: string | undefined, ...texts: (string | undefined)[]) {
  const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = texts.filter(Boolean).join(' ').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Records where a resource came from; the document keeps embedding its bytes. */
export function withOrigin<T extends Resource>(resource: T, key: AssetKey, source: AssetSource['kind']): T {
  return { ...resource, origin: { key, source } };
}
