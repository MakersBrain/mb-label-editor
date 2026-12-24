// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The package types the printer SDK's WebAssembly module with its own interface, `PrinterSdkWasm`, so that it does not
 * depend on `@makersbrain/printer-sdk`. The PWA, which does, passes the real module to `createPrinterSdk` and
 * `createPrinterMethods`. This file has no runtime part: `npm run check` fails here when the real web module stops
 * fitting the interface. The module mb-studio builds is the printers-only one (story E2-18), whose exports are a
 * subset of the full module's, so this check holds for either build. Its `plan` takes the module's `MonoPage`, field
 * for field, so a change to it fails here. tests/studio-sdk-wasm-types.ts checks the Studio module.
 *
 * The package does not list the SDK. This file (types) and print.test.ts, print-through-pages.test.ts,
 * worker-sdk.test.ts and resource-store.test.ts (the node build, at runtime) get it through the PWA's workspace dependency, which npm hoists
 * to the root.
 */
import type * as web from '@makersbrain/printer-sdk/web';
import type { PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';

/** The real module, as `import * as wasm from '@makersbrain/printer-sdk/web'` gives it, assigned to the interface. */
export const realModule = (module: typeof web): PrinterSdkWasm => module;
