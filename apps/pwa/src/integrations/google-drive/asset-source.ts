// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  assetKey,
  importAsset,
  importFont,
  matchesQuery,
  pageItems,
  parseAssetKey,
  withOrigin,
  type AssetItem,
  type AssetKind,
  type AssetSource,
  type LabelDocument,
} from '@makersbrain/studio-editor';
import { DriveError } from './google.js';
import { libraryText as tr } from '../../locale.js';
import { checkEmbedded } from './assets.js';
import type { PersonalLibrary, LibraryFile } from './library.svelte.js';
import type { Category } from './folders.js';

type Library = Pick<
  PersonalLibrary,
  'account' | 'current' | 'items' | 'favorites' | 'signal' | 'locate' | 'asset' | 'read' | 'setFavorites'
> &
  Partial<Pick<PersonalLibrary, 'cached'>>;
export interface DriveAssetSourceOptions {
  /** The tab's Drive session; the source never signs in on its own. */
  drive: { readonly connected: boolean; connect(signal?: AbortSignal): Promise<unknown> };
  library: Library;
  /** Parses a Studio file, as the document session does. */
  open(file: File): Promise<LabelDocument>;
  label?: string;
}

const categories: Record<AssetKind, readonly Category[]> = {
  graphic: ['logos', 'icons', 'photos'],
  font: ['fonts'],
  template: ['templates', 'labels'],
};
const kindOf = (category: Category): AssetKind | undefined =>
  (Object.keys(categories) as AssetKind[]).find((kind) => categories[kind].includes(category));

/**
 * "My Drive": the personal Drive library as an asset source. It counts as connected only once the user has
 * connected Drive and a library is active, so searches skip it until `connect()` is called explicitly.
 */
export function createDriveAssetSource(options: DriveAssetSourceOptions): AssetSource {
  const { drive, library } = options;
  const account = () => library.account?.permissionId ?? '';
  function file(item: AssetItem): LibraryFile {
    const parsed = parseAssetKey(item.key);
    if (!parsed || parsed.source !== 'drive' || parsed.account !== account())
      throw new DriveError(
        tr('This item belongs to another Drive account.', 'Cet élément appartient à un autre compte Drive.'),
      );
    const found = library.items.find((value) => value.id === parsed.itemId);
    if (!found)
      throw new DriveError(
        tr('This item is no longer in your Drive library.', 'Cet élément n’est plus dans votre bibliothèque Drive.'),
      );
    return found;
  }
  const signal = (cancel?: AbortSignal) => (cancel ? AbortSignal.any([cancel, library.signal]) : library.signal);

  return {
    id: 'drive',
    kind: 'drive',
    get label() {
      return options.label ?? library.account?.emailAddress ?? 'My Drive';
    },
    get account() {
      return account();
    },
    kinds: ['graphic', 'font', 'template'],
    connected: () => drive.connected && !!library.current && !!library.account,
    async connect() {
      if (!drive.connected) await drive.connect();
      if (!drive.connected)
        throw new DriveError(tr('Drive connection canceled or denied.', 'Connexion Drive annulée ou refusée.'));
      // Not library.signal: activating the library replaces that signal, which would cancel the activation itself.
      if (!library.current) await library.locate(new AbortController().signal);
      if (!library.current)
        throw new DriveError(
          tr(
            'Choose a Drive library in Storage and sync.',
            'Choisissez une bibliothèque Drive dans Stockage et synchronisation.',
          ),
        );
    },
    actions: (item) => (item.kind === 'template' ? ['insert', 'favorite'] : ['insert', 'save-offline', 'favorite']),
    async search(search) {
      const wanted = categories[search.kind];
      const favorites = new Set(library.favorites);
      const items = library.items
        .filter((value) => wanted.includes(value.kind) && matchesQuery(search.query, value.name))
        .map((value): AssetItem => ({
          key: assetKey('drive', account(), value.id),
          kind: kindOf(value.kind)!,
          title: value.name,
          detail: value.kind,
          ...(favorites.has(value.id) ? { favorite: true } : {}),
        }));
      search.signal?.throwIfAborted();
      const page = pageItems(items, search);
      // Items with a cached copy of their current version already work offline, so Save offline is not offered.
      if (library.cached) {
        const files = new Map(library.items.map((value) => [value.id, value]));
        const cached = await Promise.all(
          page.items.map((item) => {
            const target = files.get(parseAssetKey(item.key)?.itemId ?? '');
            return target && item.kind !== 'template' ? library.cached!(target) : false;
          }),
        );
        search.signal?.throwIfAborted();
        page.items = page.items.map((item, index) => (cached[index] ? { ...item, offline: true } : item));
      }
      return page;
    },
    async load(item, cancel) {
      const target = file(item);
      if (item.kind === 'template') {
        const document = await options.open(await library.read(target, signal(cancel)));
        await checkEmbedded(document);
        return { kind: 'template', document };
      }
      const asset = await library.asset(target, signal(cancel));
      const key = assetKey('drive', account(), target.id);
      if (asset.font) {
        const font = withOrigin(await importFont(asset.file, asset.font), key, 'drive');
        return { kind: 'font', family: font.family, resources: [font] };
      }
      if (asset.link)
        throw new DriveError(tr('Links are inserted from My Drive.', 'Les liens s’insèrent depuis Mon Drive.'));
      const { resource } = await importAsset(asset.file, undefined, undefined, { preserveSvg: true });
      return { kind: 'graphic', resource: withOrigin(resource, key, 'drive') };
    },
    /** Reading through the library writes the verified file to the Drive cache for this account. */
    async saveOffline(item) {
      await library.asset(file(item), library.signal);
    },
    async favorite(item) {
      const id = file(item).id;
      library.setFavorites(
        library.favorites.includes(id) ? library.favorites.filter((value) => value !== id) : [...library.favorites, id],
      );
    },
  };
}
