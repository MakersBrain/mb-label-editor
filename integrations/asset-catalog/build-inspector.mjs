// Assemble the local prototype without checking in font files or vendor bundles.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const directory = 'dist/concepts';
const template = readFileSync(new URL('./single-inspector.html', import.meta.url), 'utf8');
const { fonts } = JSON.parse(readFileSync(join(directory, 'font-catalog/fonts.json'), 'utf8'));
const google = new Map(
  fonts.flatMap((row) => row.sources.filter((s) => s.provider === 'google').map((s) => [s.name, row.sha256])),
);
const offered = [
  ['Inter', 'Sans serif'],
  ['Oswald', 'Condensed'],
  ['Lora', 'Serif'],
  ['IBM Plex Mono', 'Monospace'],
  ['Kalam', 'Handwriting'],
  ['Space Grotesk', 'Sans serif'],
  ['Playfair Display', 'Serif'],
  ['Barlow Condensed', 'Condensed'],
  ['Roboto Mono', 'Monospace'],
  ['DM Sans', 'Sans serif'],
  ['Fraunces', 'Serif'],
  ['Montserrat', 'Sans serif'],
  ['Berkshire Swash', 'Display'],
  ['Great Vibes', 'Script'],
  ['Henny Penny', 'Display'],
  ['DynaPuff', 'Display'],
  ['Limelight', 'Display'],
  ['Luckiest Guy', 'Display'],
];
const previewIds = {};
const links = [];
for (const [name] of offered) {
  const sha = google.get(name);
  if (!sha) throw Error('Missing starter font ' + name);
  previewIds[name] = sha;
  links.push('<link rel="stylesheet" href="./font-catalog/faces/' + sha + '.css">');
}

const { outputFiles } = await build({
  entryPoints: ['integrations/asset-catalog/inspector-output.mjs'],
  bundle: true,
  format: 'iife',
  globalName: 'MBOutput',
  minify: true,
  write: false,
});
const html = template
  .replace('/* OUTPUT_MODULE */', () => outputFiles[0].text)
  .replace('/* STARTER_FONTS */ null', () => JSON.stringify(offered))
  .replace('/* PREVIEW_IDS */ null', () => JSON.stringify(previewIds))
  .replace('<!-- PREVIEW_STYLES -->', () => links.join('\n'));
const output = join(directory, process.argv[2] || 'single-inspector.html');
writeFileSync(output, html);
console.log('Wrote ' + output);
