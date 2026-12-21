// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StudioServices } from '@makersbrain/studio-editor';
import type { BrowserSdk } from '@makersbrain/studio-editor/engine';

/**
 * The services `EditLabels` gives its editor: the printer SDK once it loaded, which also materialises records, and
 * no browser storage for the Sheets rows. `sdk` is read each time, so the editor follows the SDK as it loads.
 */
export function editLabelServices(sdk: () => BrowserSdk | undefined) {
  return {
    printing: {
      get sdk() {
        return sdk();
      },
      get materializer() {
        return sdk();
      },
    },
    host: { persistData: false },
  } satisfies StudioServices;
}
