// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Gives the editor its `StudioServices` through Svelte context. The helpers live in ui because only ui may import
 * Svelte; `services.ts` keeps the interface.
 */
import { getContext, setContext, type Snippet } from 'svelte';
import type { StudioAssetServices, StudioHostServices, StudioPrintingServices, StudioServices } from '../services.js';
import type { createAssetLibrary } from './assets/asset-library.svelte.js';
import type { PersonalAssetContext, PersonalAssetPanel } from './components/AssetPanel.svelte';

declare module '../services.js' {
  interface StudioAssetServices {
    /** The browser asset library behind This browser; file imports on the Assets page are saved to it. */
    library?: ReturnType<typeof createAssetLibrary>;
    /**
     * @deprecated Offer a personal library as an asset source instead. Until the next major release, the Assets page
     * still renders `personalPanel` under the chooser, headed by `personal.label`.
     */
    personal?: PersonalAssetPanel;
    /** @deprecated See `personal`. */
    personalPanel?: Snippet<[PersonalAssetContext]>;
  }
}

const key = Symbol('studio-services');

/**
 * Gives `services` to every `LabelEditor` below the calling component. Call it while the component initialises,
 * like `setContext`. Give a value that changes as a getter so the editor follows it.
 */
export function setStudioServices(services: StudioServices): StudioServices {
  return setContext(key, services);
}

/** The services an ancestor gave with `setStudioServices`, or undefined when none did. */
export function getStudioServices(): StudioServices | undefined {
  return getContext<StudioServices | undefined>(key);
}

/** The service and host props `LabelEditor` still accepts, deprecated in favour of `setStudioServices`. */
export interface StudioServiceProps {
  sdk?: StudioPrintingServices['sdk'];
  materializer?: StudioPrintingServices['materializer'];
  printers?: StudioPrintingServices['printers'];
  printerId?: StudioPrintingServices['printerId'];
  onPrinter?: StudioPrintingServices['onPrinter'];
  resourceProvider?: StudioAssetServices['resourceProvider'];
  assetSources?: StudioAssetServices['sources'];
  assetLibrary?: StudioAssetServices['library'];
  assetRevision?: StudioAssetServices['revision'];
  assetCatalog?: StudioAssetServices['catalog'];
  personalAssets?: StudioAssetServices['personal'];
  personalPanel?: StudioAssetServices['personalPanel'];
  onStorageSettings?: StudioHostServices['onStorageSettings'];
  onOpenTemplate?: StudioHostServices['onOpenTemplate'];
  onChooseData?: StudioHostServices['onChooseData'];
  persistData?: StudioHostServices['persistData'];
}

/** The services the props of `LabelEditor` give, grouped as `StudioServices`; an absent prop stays undefined. */
export function servicesFromProps(props: StudioServiceProps): StudioServices {
  return {
    printing: {
      sdk: props.sdk,
      materializer: props.materializer,
      printers: props.printers,
      printerId: props.printerId,
      onPrinter: props.onPrinter,
    },
    assets: {
      resourceProvider: props.resourceProvider,
      sources: props.assetSources,
      library: props.assetLibrary,
      revision: props.assetRevision,
      catalog: props.assetCatalog,
      personal: props.personalAssets,
      personalPanel: props.personalPanel,
    },
    host: {
      onStorageSettings: props.onStorageSettings,
      onOpenTemplate: props.onOpenTemplate,
      onChooseData: props.onChooseData,
      persistData: props.persistData,
    },
  };
}
