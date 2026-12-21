// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Gives the editor its `StudioServices` through Svelte context. The helpers live in ui because only ui may import
 * Svelte; `services.ts` keeps the interface.
 */
import { getContext, setContext, type Snippet } from 'svelte';
import type { StudioServices } from '../services.js';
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
