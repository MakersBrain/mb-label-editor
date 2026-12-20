// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The contract between asset sources (roadmap step 1) and the Assets chooser (UI port stage 4).
 * Every source (This browser, My Drive, MakersBrain library, External sources, Team assets) answers the same calls,
 * and every item is named by `source:account:itemId` so identical item ids from two sources never collide.
 */
import type { Resource } from '../../model/model.js';

export type AssetSourceKind = 'browser' | 'drive' | 'library' | 'external' | 'team';
export type AssetKind = 'graphic' | 'font' | 'template';
/** Actions a source can offer; the chooser shows only those a source declares. */
export type AssetAction = 'search' | 'insert' | 'save-offline' | 'delete' | 'favorite' | 'rename';

/** `source:account:itemId`. The account is empty for sources without accounts, giving `browser::itemId`. */
export type AssetKey = `${string}:${string}:${string}`;

export function assetKey(source: string, account: string, itemId: string): AssetKey {
  return `${source}:${account}:${itemId}`;
}

/** Splits a key at its first two colons; item ids may contain colons. */
export function parseAssetKey(key: string): { source: string; account: string; itemId: string } | undefined {
  const first = key.indexOf(':');
  const second = first < 0 ? -1 : key.indexOf(':', first + 1);
  if (first <= 0 || second < 0) return undefined;
  return { source: key.slice(0, first), account: key.slice(first + 1, second), itemId: key.slice(second + 1) };
}

export interface AssetItem {
  key: AssetKey;
  kind: AssetKind;
  title: string;
  /** Small image for the grid; fonts may use a rendered sample. */
  previewUrl?: string;
  /** Font family, template size or file type, shown under the title. */
  detail?: string;
  /** True when the item can be inserted without a network connection. */
  offline?: boolean;
  /** True when the user starred the item; only sources offering `favorite` set it. */
  favorite?: boolean;
}

export interface AssetPage {
  items: AssetItem[];
  /** Opaque cursor for the next page; absent on the last page. */
  next?: string;
  total?: number;
}

export interface AssetSearch {
  kind: AssetKind;
  query?: string;
  cursor?: string;
  pageSize?: number;
  signal?: AbortSignal;
}

/** What inserting produces: a resource to embed, a font to register, or a template document to open. */
export type AssetContent =
  | { kind: 'graphic'; resource: Resource }
  | { kind: 'font'; family: string; resources: Resource[] }
  | { kind: 'template'; document: unknown };

export interface AssetSource {
  /** The `source` part of every key this source issues. */
  readonly id: string;
  readonly kind: AssetSourceKind;
  /** Shown in the chooser's source filter, e.g. "This browser" or the Drive account email. */
  readonly label: string;
  readonly account: string;
  /** Asset kinds this source holds. */
  readonly kinds: readonly AssetKind[];
  /** A disconnected source is listed but skipped by searches, and named as skipped. */
  connected(): boolean;
  /** Explicit connect, e.g. Drive sign-in. Absent for sources that are always connected. */
  connect?(): Promise<void>;
  actions(item: AssetItem): readonly AssetAction[];
  search(options: AssetSearch): Promise<AssetPage>;
  load(item: AssetItem, signal?: AbortSignal): Promise<AssetContent>;
  saveOffline?(item: AssetItem): Promise<void>;
  remove?(item: AssetItem): Promise<void>;
  /** Toggles the item's star. Present when the source offers `favorite`. */
  favorite?(item: AssetItem): Promise<void>;
  /**
   * Fetches the preview for sources whose `previewUrl` needs credentials (a catalog path or a Drive file).
   * When absent, `previewUrl` is a plain or data URL the chooser can show directly.
   */
  preview?(item: AssetItem, signal?: AbortSignal): Promise<Blob>;
}

/** The set of sources a host offers; the chooser searches the connected ones and reports the rest. */
export interface AssetSourceRegistry {
  sources(): readonly AssetSource[];
  /** The source that issued a key. */
  get(key: AssetKey): AssetSource | undefined;
}
