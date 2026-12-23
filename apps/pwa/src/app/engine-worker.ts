// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker (story E2-28): it loads the printer SDK's WebAssembly module and serves today's adapter's
 * document methods to the page (`loadPrinterSdk` in printer-sdk.ts). The worker lives in the app because the editor
 * package does not import the SDK; it passes the module to the package's `serveEngine`.
 */
import init, * as wasm from '@makersbrain/printer-sdk/web';
import { serveEngine } from '@makersbrain/studio-editor/engine';

serveEngine(async () => {
  await init();
  return wasm;
});
