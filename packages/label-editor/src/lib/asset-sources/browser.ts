// SPDX-License-Identifier: AGPL-3.0-or-later
import manifest from '../../../assets/public-catalogue.json';
import { bundledFontName, bundledFonts, loadBundledFont, type BundledFont } from '../bundled-fonts.js';
import type { CatalogueAsset } from '../catalogue.js';
import { sha256 } from '../files.js';
import { importFont } from '../imports.js';
import { uuid, type FontResource, type LabelDocument, type Resource } from '../model.js';
import type { EditorDatabase } from '../persistence/database.js';
import type { createAssetLibrary } from '../asset-library.svelte.js';
import { matchesQuery, pageItems, withOrigin } from './registry.js';
import {
  assetKey,
  parseAssetKey,
  type AssetAction,
  type AssetContent,
  type AssetItem,
  type AssetKind,
  type AssetSource,
} from './types.js';

type Library = ReturnType<typeof createAssetLibrary>;
export interface BrowserAssetSourceOptions {
  /** The IndexedDB library from `createAssetLibrary`. `restore` runs once, before the first search. */
  library: Pick<Library, 'privateAssets' | 'savedResources' | 'favorites' | 'favorite' | 'removeLocal'> &
    Partial<Pick<Library, 'restore' | 'removeResource'>>;
  /** Saved designs double as templates, as in Home and the Sheets template picker. */
  database: Pick<EditorDatabase, 'listDocuments' | 'removeDocument'>;
  /** Shipped artwork; defaults to the public catalogue bundled with the editor. */
  catalogue?: readonly CatalogueAsset[];
  /** Shipped font faces; defaults to the bundled fonts. */
  fonts?: readonly BundledFont[];
  loadFont?: (item: BundledFont) => Promise<FontResource>;
  label?: string;
}

const shipped = () => (manifest as CatalogueAsset[]).filter((item) => item.visibility === 'public');
const dataUrl = (mimeType: string, data: string) => `data:${mimeType};base64,${data}`;
const isFont = (resource: Resource): resource is FontResource =>
  resource.mimeType.startsWith('font/') || 'family' in resource;

/** "This browser": the IndexedDB library, shipped artwork and fonts, and designs saved in this browser. */
export function createBrowserAssetSource(options: BrowserAssetSourceOptions): AssetSource {
  const { library, database } = options;
  const catalogue = () => options.catalogue ?? shipped();
  const fonts = options.fonts ?? bundledFonts;
  const loadFont = options.loadFont ?? loadBundledFont;
  let restored: Promise<void> | undefined;
  let documents: LabelDocument[] = [];
  const key = (itemId: string) => assetKey('browser', '', itemId);
  const restore = () => (restored ??= Promise.resolve(library.restore?.()).catch(() => {}));
  const privateIds = () => new Set(library.privateAssets.map((item) => item.id));

  function catalogueItems(kind: AssetKind) {
    const all = [...catalogue(), ...library.privateAssets];
    return all
      .filter((item) => (kind === 'font' ? item.kind === 'font' : item.kind === 'icon' || item.kind === 'frame'))
      .filter((item) => !!item.dataBase64)
      .map((item): AssetItem & { search: string[] } => ({
        key: key('catalogue/' + item.id),
        kind,
        title: item.name,
        detail: item.font?.family ?? item.category,
        offline: true,
        ...(kind === 'graphic' ? { previewUrl: dataUrl(item.mediaType, item.dataBase64!) } : {}),
        ...(library.favorites.has(item.id) ? { favorite: true } : {}),
        search: [item.name, item.category, ...item.tags, item.font?.family ?? ''],
      }));
  }
  function savedItems(kind: AssetKind) {
    return library.savedResources
      .filter((resource) => (kind === 'font' ? isFont(resource) : resource.mimeType.startsWith('image/')))
      .map((resource): AssetItem & { search: string[] } => ({
        key: key('resource/' + resource.sha256),
        kind,
        title: resource.name,
        offline: true,
        ...(isFont(resource)
          ? { detail: resource.family }
          : { previewUrl: dataUrl(resource.mimeType, resource.data), detail: resource.mimeType }),
        search: [resource.name, isFont(resource) ? resource.family : ''],
      }));
  }
  function bundledItems(): (AssetItem & { search: string[] })[] {
    return fonts.map((item) => ({
      key: key('bundled/' + item.id),
      kind: 'font',
      title: bundledFontName(item),
      detail: item.family,
      offline: true,
      search: [item.family, bundledFontName(item)],
    }));
  }
  async function templateItems(): Promise<(AssetItem & { search: string[] })[]> {
    documents = await database.listDocuments();
    return documents.map((document) => ({
      key: key('document/' + document.id),
      kind: 'template',
      title: document.title,
      detail: `${document.media.width} × ${document.media.height} mm`,
      offline: true,
      search: [document.title],
    }));
  }
  function part(item: AssetItem) {
    const parsed = parseAssetKey(item.key);
    if (!parsed || parsed.source !== 'browser') throw new Error(`Not a browser asset: ${item.key}`);
    const slash = parsed.itemId.indexOf('/');
    return { type: parsed.itemId.slice(0, slash), id: parsed.itemId.slice(slash + 1) };
  }
  async function catalogueContent(item: AssetItem, asset: CatalogueAsset): Promise<AssetContent> {
    const bytes = Uint8Array.from(atob(asset.dataBase64 ?? ''), (character) => character.charCodeAt(0));
    if ((await sha256(bytes.buffer)) !== asset.sha256) throw new Error(`Catalogue hash mismatch for ${asset.name}`);
    if (asset.kind === 'font') {
      const font = await importFont(new File([bytes as BlobPart], asset.name, { type: asset.mediaType }), asset.font);
      return { kind: 'font', family: font.family, resources: [withOrigin(font, item.key, 'browser')] };
    }
    const resource: Resource = {
      id: uuid(),
      name: asset.name,
      mimeType: asset.mediaType,
      sha256: asset.sha256,
      data: asset.dataBase64!,
    };
    return { kind: 'graphic', resource: withOrigin(resource, item.key, 'browser') };
  }

  return {
    id: 'browser',
    kind: 'browser',
    label: options.label ?? 'This browser',
    account: '',
    kinds: ['graphic', 'font', 'template'],
    connected: () => true,
    actions(item) {
      const { type, id } = part(item);
      const actions: AssetAction[] = ['insert'];
      if (type === 'catalogue') actions.push('favorite');
      if (type === 'resource' || type === 'document' || (type === 'catalogue' && privateIds().has(id)))
        actions.push('delete');
      return actions;
    },
    async search(search) {
      await restore();
      search.signal?.throwIfAborted();
      const all =
        search.kind === 'template'
          ? await templateItems()
          : search.kind === 'font'
            ? [...savedItems('font'), ...catalogueItems('font'), ...bundledItems()]
            : [...savedItems('graphic'), ...catalogueItems('graphic')];
      search.signal?.throwIfAborted();
      const matched = all
        .filter((item) => matchesQuery(search.query, ...item.search))
        .map(({ search: _terms, ...item }) => item);
      return pageItems(matched, search);
    },
    async load(item, signal) {
      await restore();
      const { type, id } = part(item);
      if (type === 'resource') {
        const resource = library.savedResources.find((value) => value.sha256 === id);
        if (!resource) throw new Error(`${item.title} is no longer in this browser.`);
        const copy = withOrigin(structuredClone(resource), item.key, 'browser');
        return isFont(copy)
          ? { kind: 'font', family: copy.family, resources: [copy] }
          : { kind: 'graphic', resource: copy };
      }
      if (type === 'catalogue') {
        const asset = [...catalogue(), ...library.privateAssets].find((value) => value.id === id);
        if (!asset) throw new Error(`${item.title} is no longer in this browser.`);
        return catalogueContent(item, asset);
      }
      if (type === 'bundled') {
        const face = fonts.find((value) => value.id === id);
        if (!face) throw new Error(`${item.title} is not bundled with this version.`);
        const font = await loadFont(face);
        signal?.throwIfAborted();
        return { kind: 'font', family: font.family, resources: [withOrigin(font, item.key, 'browser')] };
      }
      if (type === 'document') {
        let document = documents.find((value) => value.id === id);
        if (!document) document = (await database.listDocuments()).find((value) => value.id === id);
        if (!document) throw new Error(`${item.title} is no longer in this browser.`);
        return { kind: 'template', document: structuredClone(document) };
      }
      throw new Error(`Unknown browser asset: ${item.key}`);
    },
    async remove(item) {
      const { type, id } = part(item);
      if (type === 'resource') {
        if (!library.removeResource) throw new Error('This library cannot delete saved resources.');
        await library.removeResource(id);
      } else if (type === 'document') {
        await database.removeDocument(id);
        documents = documents.filter((value) => value.id !== id);
      } else if (type === 'catalogue' && privateIds().has(id)) await library.removeLocal(id);
      else throw new Error(`${item.title} cannot be deleted.`);
    },
    async favorite(item) {
      const { type, id } = part(item);
      if (type !== 'catalogue') throw new Error(`${item.title} cannot be starred.`);
      await library.favorite(id);
    },
  };
}
