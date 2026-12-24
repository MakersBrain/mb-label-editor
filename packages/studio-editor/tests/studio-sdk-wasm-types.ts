// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The package types the Studio SDK's WebAssembly module with its own interface, `StudioSdkWasm`, so that it does not
 * depend on `@makersbrain/studio-sdk` (story E2-18, as E0-16 keeps the printer SDK out). The PWA, which does, passes
 * the real module to `createPrinterSdk`. This file has no runtime part: `npm run check` fails here when the real web
 * module stops fitting the interface. Its `renderMonoPage` returns the module's `MonoPage`, field for field, so a
 * change to it fails here. The PDF module (`@makersbrain/studio-sdk/pdf/web`, story E2-38) is checked against
 * `PdfSdkWasm` the same way, its `PdfPage` and `LaPosteStamp` with it. tests/printer-sdk-wasm-types.ts checks the
 * printer module.
 *
 * The package does not list the SDK. This file (types) and batch-pdf.test.ts, text-runs.test.ts,
 * print-through-pages.test.ts, worker-sdk.test.ts, resource-store.test.ts and inline-host.test.ts (the node build, at
 * runtime) get it through the PWA's workspace dependency, which npm hoists to the root.
 */
import type * as pdfWeb from '@makersbrain/studio-sdk/pdf/web';
import type * as web from '@makersbrain/studio-sdk/web';
import type { EngineError } from '../src/engine/engine.js';
import type { PdfSdkWasm, StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import type { STUDIO_ERROR_CODES } from '../src/engine/studio-errors.js';

/** The real module, as `import * as wasm from '@makersbrain/studio-sdk/web'` gives it, assigned to the interface. */
export const realModule = (module: typeof web): StudioSdkWasm => module;
/** The real PDF module, as `import * as pdf from '@makersbrain/studio-sdk/pdf/web'` gives it. */
export const realPdfModule = (module: typeof pdfWeb): PdfSdkWasm => module;
/** The Studio module no longer holds the PDF import: it is the PDF module's alone. */
export const noPdfImport: Extract<keyof typeof web, keyof PdfSdkWasm> extends never ? true : never = true;
/** What the module throws (story E2-36) is an `EngineError`. */
export const thrownError = (error: web.StudioError): EngineError => error;
/** So is what the PDF module throws (story E2-38): the same type, declared in its own types. */
export const thrownPdfError = (error: pdfWeb.StudioError): EngineError => error;
/** The editor's list of codes and the package's union of them name the same codes. */
export const listedCode = (code: (typeof STUDIO_ERROR_CODES)[number]): web.StudioErrorCode => code;
export const unionCode = (code: web.StudioErrorCode): (typeof STUDIO_ERROR_CODES)[number] => code;
