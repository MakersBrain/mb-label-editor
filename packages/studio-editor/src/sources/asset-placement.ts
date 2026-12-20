// SPDX-License-Identifier: AGPL-3.0-or-later
import { addElement, addFont, addResource } from '../core/commands.js';
import { fontMimeType, importAsset, importFont, type ImportedSvgElement } from '../formats/imports.js';
import { uuid, type Resource, type FontResource, type Point } from '../model/model.js';
import type { CatalogueAsset } from './catalogue.js';
import type { ExternalAsset, ExternalFont, ExternalResourceProvider } from './external-resources/types.js';
import type { EditorStore } from '../ui/store.svelte.js';
import type { PrinterSdk } from '../engine/sdk-types.js';
import { bundledFontName as bundledName, embedBundledFont, type BundledFont } from './fonts/bundled-fonts.js';
import type { createAssetLibrary } from '../ui/assets/asset-library.svelte.js';
import { assetKey, type AssetContent } from './types.js';
import { providerSourceKind } from './external-resources/settings.js';
import type { ExternalResourceConnectionManager } from './external-resources/manager.js';

export function createAssetPlacement(options: {
  editor: EditorStore;
  readonly sdk: PrinterSdk | undefined;
  readonly provider: ExternalResourceProvider | undefined;
  readonly profile: 'photo' | 'logo' | 'line-art';
  library: Pick<ReturnType<typeof createAssetLibrary>, 'remember' | 'saveResource'>;
  status(value: string): void;
  refresh(): Promise<void>;
  /** The connections, so a remote origin names the same source kind as `externalAssetSources`. */
  readonly connections?: Pick<ExternalResourceConnectionManager, 'connections'>;
}) {
  const { remember, saveResource } = options.library;
  function place(resource: Resource, width = 20, height = 20, at?: Point, editableElement?: ImportedSvgElement) {
    if (resource.mimeType.startsWith('font/')) {
      options.editor.execute(addFont(resource as FontResource));
      return;
    }
    options.editor.execute(addResource(resource));
    const origin = at ? { x: Math.max(0, at.x - width / 2), y: Math.max(0, at.y - height / 2) } : { x: 2, y: 2 };
    const base = {
      id: uuid(),
      name: resource.name,
      resourceId: resource.id,
      transform: { ...origin, width, height, rotation: 0 },
      zIndex: options.editor.document.elements.length,
      visible: true,
      locked: false,
    };
    const dither =
      options.profile === 'photo'
        ? { algorithm: 'floyd-steinberg' as const, threshold: 128 }
        : options.profile === 'logo'
          ? { algorithm: 'bayer' as const, threshold: 128 }
          : { algorithm: 'threshold' as const, threshold: 150 };
    options.editor.execute(
      addElement(
        editableElement?.type === 'path'
          ? {
              ...base,
              type: 'path',
              commands: editableElement.commands,
              strokeWidth: 0,
              filled: true,
              fillColor: '#000000',
              strokeColor: '#000000',
              fillRule: 'nonzero',
            }
          : editableElement?.type === 'qr'
            ? { ...base, ...editableElement }
            : editableElement?.type === 'barcode'
              ? {
                  ...base,
                  type: 'barcode',
                  value: editableElement.value,
                  symbology: editableElement.symbology,
                  showText: editableElement.showText,
                }
              : resource.mimeType === 'image/svg+xml'
                ? { ...base, type: 'svg' }
                : { ...base, type: 'image', fit: 'contain', dither },
      ),
    );
  }
  async function verifiedBytes(item: CatalogueAsset) {
    const bytes = Uint8Array.from(atob(item.dataBase64 ?? ''), (character) => character.charCodeAt(0));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
    if (hash !== item.sha256) throw new Error(`Catalogue hash mismatch for ${item.name}`);
    return bytes;
  }
  async function use(item: CatalogueAsset, at?: Point) {
    if (!item.dataBase64) return;
    const origin = { key: assetKey('browser', '', 'catalogue/' + item.id), source: 'browser' };
    const data = await verifiedBytes(item);
    const font = item.kind === 'font' ? fontMimeType(data, item.name, item.mediaType) : undefined;
    if (font) {
      const imported = {
        ...(await importFont(new File([data as BlobPart], item.name, { type: font }), item.font)),
        origin,
      };
      options.editor.execute(addFont(imported));
      await saveResource(imported);
      await remember(item.id);
      options.status(`Added ${item.name}`);
      return;
    }
    const resource = {
      id: uuid(),
      name: item.name,
      mimeType: item.mediaType,
      sha256: item.sha256,
      data: item.dataBase64,
      origin,
    };
    place(resource, 20, 20, at);
    await saveResource(resource);
    await remember(item.id);
    options.status(`Added ${item.name}`);
  }
  /** The key a remote item gets from the matching asset source, so both paths record the same origin. */
  function remoteOrigin(provider: ExternalResourceProvider, itemId: string) {
    const source = providerSourceKind(provider, options.connections);
    return { key: assetKey(source, provider.connectionId, itemId), source };
  }
  async function useRemoteAsset(item: ExternalAsset, at?: Point) {
    if (!options.provider) return;
    const origin = remoteOrigin(options.provider, 'asset/' + item.id);
    try {
      options.status(`Downloading ${item.title}…`);
      const blob = await options.provider.fetchBlob(item.contentUrl);
      const file = new File([blob], item.title, { type: blob.type });
      // A catalogue may serve a face as application/octet-stream, so trust the item's own kind and the file's signature too.
      const font =
        item.kinds.includes('font') || blob.type.startsWith('font/')
          ? fontMimeType(new Uint8Array(await blob.slice(0, 4).arrayBuffer()), item.title, blob.type)
          : undefined;
      if (font) {
        const imported = { ...(await importFont(new File([blob], item.title, { type: font }))), origin };
        options.editor.execute(addFont(imported));
        await saveResource(imported);
      } else {
        const imported = await importAsset(file, options.sdk, options.editor.document.media.dpi, { preserveSvg: true });
        const resource = { ...imported.resource, origin };
        place(resource, imported.widthMm ?? 20, imported.heightMm ?? 20, at);
        await saveResource(resource);
      }
      await remember(`remote:${item.id}`);
      options.status(`Added ${item.title}`);
    } catch (error) {
      options.status(message(error));
    }
  }
  async function useRemoteFont(item: ExternalFont) {
    if (!options.provider) return;
    try {
      options.status(`${item.availability === 'remote' ? 'Caching' : 'Downloading'} ${item.family}…`);
      let family = item;
      if (!family.faces.length || family.availability === 'remote') {
        const preferred = family.variants.includes('regular') ? ['regular'] : family.variants.slice(0, 1);
        if (!options.provider.cacheFont) throw new Error(`${options.provider.displayName} cannot cache remote fonts.`);
        family = await options.provider.cacheFont(family.id, preferred);
      }
      const face = family.faces.find((candidate) => candidate.variant === 'regular') ?? family.faces[0];
      if (!face) throw new Error(`${family.family} has no downloadable font face.`);
      const blob = await options.provider.fetchBlob(face.fileUrl);
      const extension = face.format === 'opentype' ? 'otf' : face.format === 'collection' ? 'ttc' : 'ttf';
      const mimeType = blob.type || (extension === 'ttc' ? 'font/collection' : `font/${extension}`);
      const imported = {
        ...(await importFont(new File([blob], `${family.family}.${extension}`, { type: mimeType }), {
          family: face.familyName || family.family,
          weight: face.weight,
          style: face.style === 'italic' ? 'italic' : 'normal',
        })),
        origin: remoteOrigin(options.provider, 'font/' + item.id),
      };
      options.editor.execute(addFont(imported));
      await saveResource(imported);
      await remember(`remote-font:${family.id}`);
      options.status(`Added ${family.family}`);
      await options.refresh();
    } catch (error) {
      options.status(message(error));
    }
  }
  async function useBundledFont(item: BundledFont) {
    try {
      options.status(`Adding ${bundledName(item)}…`);
      if (options.editor.document.fonts.some((font) => font.sha256 === item.sha256)) {
        options.status(`${bundledName(item)} is already in this label.`);
        return;
      }
      const imported = await embedBundledFont(options.editor, item, {
        key: assetKey('browser', '', 'bundled/' + item.id),
        source: 'browser',
      });
      await saveResource(imported);
      options.status(`Added ${bundledName(item)}`);
    } catch (error) {
      options.status(message(error));
    }
  }
  async function asset(file: File) {
    try {
      const imported = await importAsset(file, options.sdk, options.editor.document.media.dpi);
      place(imported.resource, imported.widthMm ?? 20, imported.heightMm ?? 20, undefined, imported.editableElement);
      await saveResource(imported.resource);
      options.status(`Imported and placed ${file.name}`);
    } catch (error) {
      options.status(message(error));
    }
  }
  async function font(file: File) {
    const imported = await importFont(file);
    options.editor.execute(addFont(imported));
    await saveResource(imported);
  }
  /**
   * Inserts what an asset source loaded: a graphic is placed, a font is embedded. The resources already carry
   * their origin. Templates are documents, so the host opens them instead. Nothing is saved to the browser
   * library here; keeping a copy is the source's own action.
   */
  function insert(
    content: AssetContent,
    at?: Point,
    size: { width: number; height: number } = { width: 20, height: 20 },
  ) {
    if (content.kind === 'graphic') place(content.resource, size.width, size.height, at);
    else if (content.kind === 'font') for (const font of content.resources) place(font);
    else throw new Error('Open templates as documents.');
  }
  return { use, useRemoteAsset, useRemoteFont, useBundledFont, asset, font, place, insert };
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
