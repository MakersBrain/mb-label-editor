// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The services and host hooks the editor receives as one object, instead of one `LabelEditor` prop each. A host
 * gives them through Svelte context with `setStudioServices`; `LabelEditor` reads them and lets an explicit prop win.
 *
 * This file names no ui type, because only ui may import Svelte. The asset library and the deprecated personal asset
 * panel have ui types: `ui/services-context.ts` adds them to `StudioAssetServices` by module augmentation.
 *
 * Give a value that changes as a getter, for example `get sdk() { return sdk; }`, so the editor follows it.
 */
import type { LabelDocument } from './model/model.js';
import type { DocumentMaterializer } from './engine/materialization.js';
import type { PrinterDefinition, PrinterSdk } from './engine/sdk-types.js';
import type { AssetCatalogClient } from './sources/asset-catalog/client.js';
import type { ExternalResourceProvider } from './sources/external-resources/types.js';
import type { AssetSourceRegistry } from './sources/types.js';

/** The printer SDK and the printers the host offers. */
export interface StudioPrintingServices {
  sdk?: PrinterSdk;
  materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
  /** Without them the editor offers no printer. */
  printers?: PrinterDefinition[];
  printerId?: string;
  onPrinter?: (id: string) => void;
}

/** Where the Assets chooser and the Inspector find artwork, fonts and templates. */
export interface StudioAssetServices {
  /** The external resource connection. Without `sources`, the chooser offers This browser and this connection. */
  resourceProvider?: ExternalResourceProvider;
  /**
   * Asset sources for the Assets chooser on the Assets page, such as This browser, My Drive, the MakersBrain library
   * and external sources. Without them the chooser offers This browser and `resourceProvider`.
   */
  sources?: AssetSourceRegistry;
  /** Changing it makes the Assets chooser search again, for example after a source connected. */
  revision?: number;
  /** @deprecated Give `resourceProvider` instead. */
  catalog?: AssetCatalogClient;
}

/** What the editor asks of the app around it. */
export interface StudioHostServices {
  /** Opens the host's Storage and sync settings from the Assets chooser. */
  onStorageSettings?: () => void;
  /** Opens a template chosen in the chooser. Without it the editor replaces its document with the copy. */
  onOpenTemplate?: (document: LabelDocument) => void;
  onChooseData?: () => void;
  /** Hosts working with temporary records can opt out of browser data storage. Defaults to true. */
  persistData?: boolean;
}

export interface StudioServices {
  printing?: StudioPrintingServices;
  assets?: StudioAssetServices;
  host?: StudioHostServices;
}

/** Services with every group present, as `resolveServices` returns them. */
export type ResolvedStudioServices = Required<StudioServices>;

/** One group: the context's values, then every value the props give, so a prop wins unless it is undefined. */
function resolveGroup<T extends object>(props: T | undefined, context: T | undefined): T {
  const group: Record<string, unknown> = { ...context };
  for (const [key, value] of Object.entries(props ?? {})) if (value !== undefined) group[key] = value;
  return group as T;
}

/**
 * The services the editor uses: each value given in `props` wins over the same value in `context`. The result is a
 * plain snapshot, so call it where reactive reads are tracked (for example in `$derived`) to follow getters.
 */
export function resolveServices(props: StudioServices, context?: StudioServices): ResolvedStudioServices {
  return {
    printing: resolveGroup(props.printing, context?.printing),
    assets: resolveGroup(props.assets, context?.assets),
    host: resolveGroup(props.host, context?.host),
  };
}
