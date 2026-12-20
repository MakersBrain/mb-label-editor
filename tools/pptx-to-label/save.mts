// SPDX-License-Identifier: AGPL-3.0-or-later
// For every *.model.json in a directory: save as .mbs.json with the editor's own serializer, round-trip it,
// and write an SVG preview (embedded fonts inlined) for visual comparison.
// Usage: npx tsx tools/pptx-to-label/save.mts <dir>
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const src = new URL('../../packages/studio-editor/src', import.meta.url).href;
const { serializeDocument, parseDocument } = await import(`${src}/formats/files.ts`);
const { assertV4Document } = await import(`${src}/model/model.ts`);
const { exportSvg } = await import(`${src}/formats/svg-export.ts`);

const [dir] = process.argv.slice(2);
let failures = 0;
for (const file of readdirSync(dir)
  .filter((name) => name.endsWith('.model.json'))
  .sort()) {
  const stem = file.replace(/\.model\.json$/, '');
  try {
    const model = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    assertV4Document(model);
    const text = serializeDocument(model);
    const back = parseDocument(text);
    assertV4Document(back);
    if (back.elements.length !== model.elements.length || back.fonts.length !== model.fonts.length)
      throw new Error(`round trip lost data: ${back.elements.length}/${model.elements.length} elements`);
    for (const element of model.elements) {
      const restored = back.elements.find((item: { id: string }) => item.id === element.id);
      if (!restored || restored.type !== element.type) throw new Error(`element ${element.name} changed type`);
      if (element.fontResourceId && restored.fontResourceId !== element.fontResourceId)
        throw new Error(`element ${element.name} lost its font`);
    }
    writeFileSync(join(dir, stem + '.mbs.json'), text);
    const faces = back.fonts
      .map(
        (font: { family: string; weight: number; style: string; mimeType: string; data: string }) =>
          `@font-face{font-family:'${font.family}';font-weight:${font.weight};font-style:${font.style};src:url(data:${font.mimeType};base64,${font.data})}`,
      )
      .join('');
    const svg = new TextDecoder()
      .decode(exportSvg(back))
      .replace(/(<svg[^>]*>)/, `$1<style>${faces}</style><rect width="100%" height="100%" fill="white"/>`);
    writeFileSync(join(dir, stem + '.svg'), svg);
    console.log(`ok   ${stem}: ${back.elements.length} elements, ${(text.length / 1024).toFixed(0)} KiB`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL ${stem}: ${(error as Error).message}`);
  }
}
process.exitCode = failures ? 1 : 0;
