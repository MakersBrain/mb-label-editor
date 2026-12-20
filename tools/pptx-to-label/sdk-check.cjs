// SPDX-License-Identifier: AGPL-3.0-or-later
// Validate and render saved .mbs.json files with the printer SDK the editor uses (its Node build).
// Usage: node tools/pptx-to-label/sdk-check.cjs <file.mbs.json>...
const fs = require('fs');
const wasm = require('@makersbrain/printer-sdk/node');
for (const file of process.argv.slice(2)) {
  const doc = fs.readFileSync(file, 'utf8');
  const errors = JSON.parse(wasm.validateDocument(doc));
  let render = 'ok';
  try {
    wasm.renderPng(doc);
  } catch (e) {
    render = String(e).slice(0, 160);
  }
  console.log(
    `${file.split('/').pop()}: ${errors.length} errors ${errors.slice(0, 2).join(' | ').slice(0, 200)} ; render: ${render}`,
  );
}
