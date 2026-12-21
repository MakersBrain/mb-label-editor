// SPDX-License-Identifier: AGPL-3.0-or-later
import init, * as wasm from '@makersbrain/printer-sdk/web';
import { createPrinterSdk, type BrowserSdk, type SheetDiagnostic } from '@makersbrain/studio-editor/engine';

let instance: Promise<BrowserSdk> | undefined;

/** Loads the WebAssembly printer SDK once; later calls share the first adapter, and so its diagnostics callback. */
export function loadPrinterSdk(diagnostics?: (event: SheetDiagnostic) => void): Promise<BrowserSdk> {
  return (instance ??= (async () => {
    await init();
    return createPrinterSdk(wasm, { diagnostics, onCall: perf && ((call) => perf[call]++) });
  })());
}

/** Call counters read by tests/browser/perf.spec.ts; compiled out of production builds. */
const perf =
  import.meta.env.MODE === 'test'
    ? (window.__mbPerf ??= {
        render: 0,
        measure: 0,
        materialize: 0,
        reset() {
          this.render = 0;
          this.measure = 0;
          this.materialize = 0;
        },
      })
    : undefined;
