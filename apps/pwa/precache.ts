// SPDX-License-Identifier: AGPL-3.0-or-later
import { posix, resolve, sep } from 'node:path';
import type { Rollup } from 'vite';

export interface PrecacheOptions {
  /** Vite's root; asset sources in the bundle are relative to it. */
  root: string;
  /** Absolute directory of the engine's glue and WebAssembly module (the SDK's `pkg/web`). */
  engineDir: string;
  /**
   * Engine files to leave out, by absolute source path: they are fetched on first use and the service worker
   * caches them then. Question 11 leaves the PDF import module (E2-38) out.
   */
  leaveOut?: (source: string) => boolean;
}

/**
 * The hashed files the service worker precaches so the editor starts its engine offline right after install:
 * the entry chunks and the chunks holding engine code, with their static imports, their CSS and the files it loads,
 * and the assets built from the engine directory, such as its WebAssembly module. A file whose sources are all
 * left out is not listed.
 */
export function precacheFiles(bundle: Rollup.OutputBundle, options: PrecacheOptions): string[] {
  const engineDir = resolve(options.engineDir) + sep;
  const leaveOut = options.leaveOut ?? (() => false);
  const fromEngine = (source: string) => {
    const path = resolve(options.root, source.replace(/\?.*$/, ''));
    return path.startsWith(engineDir) && !leaveOut(path);
  };
  const files = new Set<string>();
  const addCss = (fileName: string) => {
    const css = bundle[fileName];
    if (!css || css.type !== 'asset' || files.has(fileName)) return;
    files.add(fileName);
    // The fonts the stylesheet loads, so the interface keeps its type offline too.
    for (const [, url] of String(css.source).matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const asset = posix.join(posix.dirname(fileName), url);
      if (bundle[asset]?.type === 'asset') files.add(asset);
    }
  };
  const addChunk = (fileName: string) => {
    const chunk = bundle[fileName];
    if (!chunk || chunk.type !== 'chunk' || files.has(fileName)) return;
    files.add(fileName);
    for (const css of chunk.viteMetadata?.importedCss ?? []) addCss(css);
    for (const imported of chunk.imports) addChunk(imported);
  };
  for (const output of Object.values(bundle)) {
    if (output.type === 'chunk') {
      if (output.isEntry || Object.keys(output.modules).some(fromEngine)) addChunk(output.fileName);
    } else if (output.originalFileNames.length && output.originalFileNames.every(fromEngine)) {
      files.add(output.fileName);
    }
  }
  return [...files].sort();
}
