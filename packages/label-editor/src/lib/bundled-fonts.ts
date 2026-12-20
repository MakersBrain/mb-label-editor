// SPDX-License-Identifier: AGPL-3.0-or-later
import bundledFonts from '../../assets/fonts/bundled-fonts.json';
import { addFont } from './commands.js';
import { importFont } from './imports.js';
import type { FontResource, LabelDocument, Resource, ResourceOrigin, TextElement, TextRun } from './model.js';
import type { EditorStore } from './store.svelte.js';

export type BundledFont = (typeof bundledFonts)[number];
export { bundledFonts };

/**
 * Static URLs so the bundler emits the faces as assets, fetched on demand rather than inlined into
 * the app. Resolved lazily: the URL constructor needs a browser and must not run when the module loads.
 */
const bundledFontUrls: Record<string, () => string> = {
  'dejavu-sans-400.ttf': () => new URL('../../assets/fonts/dejavu-sans-400.ttf', import.meta.url).href,
  'dejavu-sans-700.ttf': () => new URL('../../assets/fonts/dejavu-sans-700.ttf', import.meta.url).href,
  'plex-sans-400.ttf': () => new URL('../../assets/fonts/plex-sans-400.ttf', import.meta.url).href,
  'plex-sans-700.ttf': () => new URL('../../assets/fonts/plex-sans-700.ttf', import.meta.url).href,
  'plex-mono-400.ttf': () => new URL('../../assets/fonts/plex-mono-400.ttf', import.meta.url).href,
  'plex-mono-700.ttf': () => new URL('../../assets/fonts/plex-mono-700.ttf', import.meta.url).href,
  'inter-400.ttf': () => new URL('../../assets/fonts/inter-400.ttf', import.meta.url).href,
  'inter-700.ttf': () => new URL('../../assets/fonts/inter-700.ttf', import.meta.url).href,
  'roboto-400.ttf': () => new URL('../../assets/fonts/roboto-400.ttf', import.meta.url).href,
  'roboto-700.ttf': () => new URL('../../assets/fonts/roboto-700.ttf', import.meta.url).href,
  'open-sans-400.ttf': () => new URL('../../assets/fonts/open-sans-400.ttf', import.meta.url).href,
  'open-sans-700.ttf': () => new URL('../../assets/fonts/open-sans-700.ttf', import.meta.url).href,
  'lato-400.ttf': () => new URL('../../assets/fonts/lato-400.ttf', import.meta.url).href,
  'lato-700.ttf': () => new URL('../../assets/fonts/lato-700.ttf', import.meta.url).href,
  'montserrat-400.ttf': () => new URL('../../assets/fonts/montserrat-400.ttf', import.meta.url).href,
  'montserrat-700.ttf': () => new URL('../../assets/fonts/montserrat-700.ttf', import.meta.url).href,
  'oswald-400.ttf': () => new URL('../../assets/fonts/oswald-400.ttf', import.meta.url).href,
  'oswald-700.ttf': () => new URL('../../assets/fonts/oswald-700.ttf', import.meta.url).href,
  'playfair-display-400.ttf': () => new URL('../../assets/fonts/playfair-display-400.ttf', import.meta.url).href,
  'playfair-display-700.ttf': () => new URL('../../assets/fonts/playfair-display-700.ttf', import.meta.url).href,
  'merriweather-400.ttf': () => new URL('../../assets/fonts/merriweather-400.ttf', import.meta.url).href,
  'merriweather-700.ttf': () => new URL('../../assets/fonts/merriweather-700.ttf', import.meta.url).href,
  'roboto-mono-400.ttf': () => new URL('../../assets/fonts/roboto-mono-400.ttf', import.meta.url).href,
  'roboto-mono-700.ttf': () => new URL('../../assets/fonts/roboto-mono-700.ttf', import.meta.url).href,
  'source-code-pro-400.ttf': () => new URL('../../assets/fonts/source-code-pro-400.ttf', import.meta.url).href,
  'source-code-pro-700.ttf': () => new URL('../../assets/fonts/source-code-pro-700.ttf', import.meta.url).href,
};
export const bundledFontUrl = (file: string): string => {
  const resolve = bundledFontUrls[file];
  if (!resolve) throw new Error(`Unknown bundled font ${file}`);
  return resolve();
};

export const bundledFontName = (item: BundledFont) => `${item.family} ${item.weight === 700 ? 'Bold' : 'Regular'}`;

/** The shipped face for a family and weight, if the editor bundles one. */
export function bundledFace(family: string, weight = 400): BundledFont | undefined {
  const lower = family.toLowerCase();
  const faces = bundledFonts.filter((item) => item.family.toLowerCase() === lower);
  return faces.find((item) => item.weight === weight) ?? faces[0];
}

/** Embeds a shipped face into the document, so a label prints in it without a catalogue or a network. */
export async function embedBundledFont(
  editor: EditorStore,
  item: BundledFont,
  origin?: ResourceOrigin,
): Promise<FontResource> {
  const existing = editor.document.fonts.find((font) => font.sha256 === item.sha256);
  if (existing) return existing;
  const loaded = await loadBundledFont(item);
  const named = origin ? { ...loaded, origin } : loaded;
  editor.execute(addFont(named));
  return named;
}

/** Fetches and verifies a shipped face; works offline once the app is cached. */
export async function loadBundledFont(item: BundledFont): Promise<FontResource> {
  const response = await fetch(bundledFontUrl(item.file));
  if (!response.ok) throw new Error(`${bundledFontName(item)} is unavailable (${response.status}).`);
  const data = new Uint8Array(await response.arrayBuffer());
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
  if (digest !== item.sha256) throw new Error(`Bundled font hash mismatch for ${item.file}`);
  const imported = await importFont(new File([data as BlobPart], item.file, { type: item.mediaType }), {
    family: item.family,
    weight: item.weight,
    style: item.style as 'normal' | 'italic',
  });
  return { ...imported, name: bundledFontName(item) };
}

/** A v3 label uses a 4-dot horizontal inset and a middle text anchor.
 * The SDK measures an embedded font from its baseline and clips it to its box. */
function legacyText(element: TextElement, dotsPerMm: number): TextElement {
  const box = element.transform;
  const size = element.fontSize;
  const pad = Math.min(4 / dotsPerMm, box.width / 2);
  const y =
    element.verticalAlign === 'middle'
      ? box.height / 2
      : element.verticalAlign === 'bottom'
        ? box.height - 2 / dotsPerMm - size * 0.6
        : 2 / dotsPerMm + size * 0.6;
  // DejaVu Sans hhea ascent and descent, in units per em. FreeType rounds both up.
  const em = size * dotsPerMm;
  const baseline =
    element.fontFamily === 'DejaVu Sans'
      ? (Math.ceil((em * 1901) / 2048) - Math.ceil((em * 483) / 2048)) / (2 * dotsPerMm)
      : size * 0.35;
  const inset = element.horizontalAlign === 'center' ? 0 : pad;
  return {
    ...element,
    verticalAlign: 'top',
    transform: {
      ...box,
      x: box.x + (element.horizontalAlign === 'left' ? inset : 0),
      width: box.width - inset,
      y: box.y + y + baseline - size,
      // The SDK rounds the box centre to a whole dot. An even height avoids a second half-dot shift.
      height: (2 * Math.ceil((em * 1.25) / 2)) / dotsPerMm,
    },
  };
}

/** Bind faces on print copies, using the original styles that SDK materialization discards. */
export async function withThermalFallback(rows: LabelDocument[], template = rows[0]): Promise<LabelDocument[]> {
  if (!rows.length) return rows;
  const legacy = template.extensions?.['makersbrain:legacy-v3'] as { dotsPerMm?: number } | undefined;
  const dotsPerMm = legacy?.dotsPerMm;
  const v3 = typeof dotsPerMm === 'number' && Number.isFinite(dotsPerMm) && dotsPerMm > 0;
  const styles = new Map(template.elements.filter((e) => e.type === 'text').map((e) => [e.id, e]));
  const missing = (family: string, weight: number) =>
    !template.fonts.some((font) => font.family === family && font.weight === weight);
  // Text the printer's built-in face can show: ASCII, except on a v3 label, whose metrics differ.
  const builtIn = (text: string) => !v3 && !/[^\p{ASCII}]/u.test(text);
  // A run with a face of its own that the label does not embed, keyed so that every row's run in
  // that face gets the same one, as every row of an element does.
  const runKey = (id: string, run: TextRun) =>
    run.fontFamily === undefined || run.fontResourceId
      ? undefined
      : `${id}\n${run.fontFamily}\n${run.fontWeight ?? 400}`;
  const ids = new Set<string>();
  const runKeys = new Set<string>();
  for (const doc of rows)
    for (const element of doc.elements) {
      if (element.type !== 'text') continue;
      for (const run of element.runs ?? []) {
        const key = runKey(element.id, run);
        if (key && !builtIn(run.text) && missing(run.fontFamily!, run.fontWeight ?? 400)) runKeys.add(key);
      }
      if (element.fontResourceId || builtIn(element.text)) continue;
      const style = styles.get(element.id) ?? element;
      if (missing(style.fontFamily, style.fontWeight)) ids.add(element.id);
    }
  if (!ids.size && !runKeys.size) return rows;
  const fonts = new Map<string, Resource>();
  const prepared: LabelDocument[] = [];
  // The SDK's automatic Bayer pattern breaks thin stems at 203 dpi.
  const threshold = { algorithm: 'threshold' as const, threshold: 128 };
  const useThreshold =
    v3 &&
    !template.extensions?.['makersbrain.render:dither'] &&
    !template.elements.some((e) => e.type === 'image' && e.dither);
  for (const doc of rows) {
    const resources = [...doc.resources];
    /** The bundled face nearest to a family and weight, embedded once per row. */
    const bind = async (family: string, fontWeight: number) => {
      const weight = fontWeight >= 600 ? 700 : 400;
      const face = bundledFace(family, weight) ?? bundledFace('DejaVu Sans', weight)!;
      let font = [...doc.fonts, ...resources].find((resource) => resource.sha256 === face.sha256);
      if (!font) {
        font = fonts.get(face.file) ?? (await loadBundledFont(face));
        fonts.set(face.file, font);
        resources.push(font);
      }
      return { fontResourceId: font.id, fontFamily: face.family, fontWeight: face.weight };
    };
    const elements: LabelDocument['elements'] = [];
    for (const element of doc.elements) {
      const own = element.type === 'text' && !element.fontResourceId && ids.has(element.id);
      const runs = element.type === 'text' && element.runs?.some((run) => runKeys.has(runKey(element.id, run) ?? ''));
      if (element.type !== 'text' || (!own && !runs)) {
        elements.push(useThreshold && element.type === 'image' ? { ...element, dither: threshold } : element);
        continue;
      }
      let text: TextElement = element;
      if (runs) {
        const bound: TextRun[] = [];
        for (const run of element.runs!)
          bound.push(
            runKeys.has(runKey(element.id, run) ?? '')
              ? { ...run, ...(await bind(run.fontFamily!, run.fontWeight ?? 400)) }
              : run,
          );
        text = { ...text, runs: bound };
      }
      if (!own) {
        elements.push(text);
        continue;
      }
      const style = styles.get(element.id) ?? element;
      text = { ...text, ...(await bind(style.fontFamily, style.fontWeight)) };
      elements.push(
        v3 ? legacyText(text, dotsPerMm) : { ...text, fontSize: Math.min(text.fontSize, text.transform.height) },
      );
    }
    const extensions = useThreshold ? { ...doc.extensions, 'makersbrain.render:dither': threshold } : doc.extensions;
    prepared.push({ ...doc, resources, elements, extensions });
  }
  return prepared;
}
