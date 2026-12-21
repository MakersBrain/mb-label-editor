// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The package types the printer SDK's WebAssembly module with its own interface, `PrinterSdkWasm`, so that it does not
 * depend on `@makersbrain/printer-sdk`. The PWA, which does, passes the real module to `createPrinterSdk`. This file
 * has no runtime part: `npm run check` fails here when the real web module stops fitting the interface. The SDK is
 * resolved through the workspace, where the PWA installs it.
 */
import type * as web from '@makersbrain/printer-sdk/web';
import type { PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';

/** The real module, as `import * as wasm from '@makersbrain/printer-sdk/web'` gives it, assigned to the interface. */
export const realModule = (module: typeof web): PrinterSdkWasm => module;
