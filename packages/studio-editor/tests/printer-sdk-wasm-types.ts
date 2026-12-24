// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The package types the printer SDK's WebAssembly module with its own interface, `PrinterSdkWasm`, so that it does not
 * depend on `@makersbrain/printer-sdk`. The PWA, which does, passes the real module to `createPrinterSdk`. This file
 * has no runtime part: `npm run check` fails here when the real web module stops fitting the interface.
 *
 * The interface holds the two calls the editor prints through (story E2-10): `renderMonoPage`, which renders a
 * document to a packed mono page with its dpi and media, and `plan`, which plans those pages. Their page type is the
 * module's `MonoPage`, field for field, so a change to it fails here.
 *
 * The package does not list the SDK. This file (types) and print.test.ts, print-through-pages.test.ts,
 * batch-pdf.test.ts and text-runs.test.ts (the node build, at runtime) get it through the PWA's workspace dependency,
 * which npm hoists to the root.
 */
import type * as web from '@makersbrain/printer-sdk/web';
import type { PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';

/** The real module, as `import * as wasm from '@makersbrain/printer-sdk/web'` gives it, assigned to the interface. */
export const realModule = (module: typeof web): PrinterSdkWasm => module;
