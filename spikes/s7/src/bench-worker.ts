// SPDX-License-Identifier: AGPL-3.0-or-later
/** The engine worker's side of a lazy open: it receives the File, reads and checks the first page itself. */
import { firstPage } from './first-page.ts';
import { BlobSource } from './source.ts';

const glue = await import(/* @vite-ignore */ '/out/wasm/base/s7_wasm_base.js');
await glue.default({ module_or_path: '/out/wasm/base/s7_wasm_base_bg.wasm' });
const validate = (bytes: Uint8Array) => JSON.parse(glue.validate(bytes, '{"container":"package"}')).valid === true;

self.addEventListener('message', async (event: MessageEvent) => {
  const { file, options } = event.data;
  try {
    self.postMessage(await firstPage(new BlobSource(file), options, validate));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
});
self.postMessage('ready');
