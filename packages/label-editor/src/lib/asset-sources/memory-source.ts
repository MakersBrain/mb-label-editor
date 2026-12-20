// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A source that holds its items in memory, and a registry over a fixed list of sources. Hosts use them for
 * bundled samples; tests use them to stand in for This browser, My Drive and the catalogs.
 */
import { parseAssetKey } from './types.js';
import type {
  AssetAction,
  AssetContent,
  AssetItem,
  AssetKey,
  AssetKind,
  AssetPage,
  AssetSearch,
  AssetSource,
  AssetSourceKind,
  AssetSourceRegistry,
} from './types.js';

export interface MemoryAssetEntry {
  item: AssetItem;
  content: AssetContent | (() => Promise<AssetContent>);
  /** Extra words the search matches besides the title and detail. */
  keywords?: string[];
}

export interface MemoryAssetSourceOptions {
  id: string;
  kind: AssetSourceKind;
  label: string;
  account?: string;
  entries: MemoryAssetEntry[];
  /** Starts disconnected when false; `connect` then connects it. */
  connected?: boolean;
  /** Offer an explicit connect action (for example a sign-in). */
  connectable?: boolean;
  actions?: readonly AssetAction[];
  /** Answers every search with this error, as a broken catalog would. */
  fail?: string;
  /** Milliseconds before a search answers, to exercise loading states and stale searches. */
  delay?: number;
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

export function createMemoryAssetSource(options: MemoryAssetSourceOptions): AssetSource & { searches: number } {
  let connected = options.connected ?? true;
  const removed = new Set<string>();
  const saved = new Set<string>();
  const kinds = [...new Set(options.entries.map((entry) => entry.item.kind))] as AssetKind[];
  const actions = options.actions ?? ['search', 'insert'];
  const source = {
    id: options.id,
    kind: options.kind,
    label: options.label,
    account: options.account ?? '',
    kinds,
    searches: 0,
    connected: () => connected,
    ...(options.connectable
      ? {
          connect: async () => {
            connected = true;
          },
        }
      : {}),
    actions: () => actions,
    async search(search: AssetSearch): Promise<AssetPage> {
      source.searches++;
      if (options.delay) await wait(options.delay, search.signal);
      if (search.signal?.aborted) throw search.signal.reason ?? new DOMException('Aborted', 'AbortError');
      if (!connected) throw new Error(`${options.label} is not connected.`);
      if (options.fail) throw new Error(options.fail);
      const terms = words(search.query ?? '');
      const matches = options.entries
        .filter((entry) => entry.item.kind === search.kind && !removed.has(entry.item.key))
        .filter((entry) => {
          const text = [entry.item.title, entry.item.detail ?? '', ...(entry.keywords ?? [])].join(' ').toLowerCase();
          return terms.every((term) => text.includes(term));
        })
        .map((entry) => (saved.has(entry.item.key) ? { ...entry.item, offline: true } : entry.item));
      const size = search.pageSize ?? 24;
      const start = Number(search.cursor ?? 0) || 0;
      const items = matches.slice(start, start + size);
      return {
        items,
        total: matches.length,
        ...(start + size < matches.length ? { next: String(start + size) } : {}),
      };
    },
    async load(item: AssetItem, signal?: AbortSignal): Promise<AssetContent> {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const entry = options.entries.find((candidate) => candidate.item.key === item.key);
      if (!entry) throw new Error(`${item.title} is no longer in ${options.label}.`);
      return typeof entry.content === 'function' ? entry.content() : entry.content;
    },
    ...(actions.includes('save-offline')
      ? {
          saveOffline: async (item: AssetItem) => {
            saved.add(item.key);
          },
        }
      : {}),
    ...(actions.includes('delete')
      ? {
          remove: async (item: AssetItem) => {
            removed.add(item.key);
          },
        }
      : {}),
  };
  return source;
}

/** A registry over a fixed list; `get` finds the source by the `source:account` part of a key. */
export function createAssetRegistry(sources: readonly AssetSource[]): AssetSourceRegistry {
  return {
    sources: () => sources,
    get(key: AssetKey) {
      const parts = parseAssetKey(key);
      return parts && sources.find((source) => source.id === parts.source && source.account === parts.account);
    },
  };
}
