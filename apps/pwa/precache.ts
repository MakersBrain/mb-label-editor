// SPDX-License-Identifier: AGPL-3.0-or-later
import { posix, resolve, sep } from 'node:path';
import type { Rollup } from 'vite';

export interface PrecacheOptions {
  /** Vite's root; asset sources in the bundle are relative to it. */
  root: string;
  /** Vite's `base`; a stylesheet names its files relative to itself when it is `./`, and from the base otherwise. */
  base: string;
  /**
   * Absolute directories of the engine's glue and WebAssembly modules: each SDK's `pkg/web`, the Studio SDK's and the
   * printer SDK's (story E2-18).
   */
  engineDirs: readonly string[];
  /**
   * Engine files to leave out, by absolute source path: they are fetched on first use and the service worker
   * caches them then.
   */
  leaveOut?: (source: string) => boolean;
  /**
   * Built files to leave out, by file name, however they were found: those of a module worker's own build name no
   * source. Question 11 leaves the PDF module (E2-38) out, the chunk of its glue and its WebAssembly module, which the
   * engine worker loads on the first PDF import.
   */
  leaveOutFile?: (fileName: string) => boolean;
  /**
   * Module workers whose built file to precache, by absolute source path, such as the engine worker (E2-28). Vite
   * emits a worker into the page's bundle as an asset that names no source (`originalFileNames` is empty), so each is
   * found by its file name, `<source name>-<hash>.js`, and only when a listed chunk names that file. The assets of the
   * worker's own build name no source either, such as the Studio SDK's module, which only the engine worker loads
   * (story E2-18): each that a listed worker's file names is listed with it.
   */
  workers?: string[];
  /** Told about a stylesheet URL that names no file of the build, which is then not precached. */
  warn?: (message: string) => void;
}

/**
 * The hashed files the service worker precaches so the editor starts its engine offline right after install:
 * the entry chunks and the chunks holding engine code, with their static imports, their CSS and the files it loads,
 * and the assets built from the engine directories, such as their WebAssembly modules. A file whose sources are all
 * left out is not listed, and neither is a file `leaveOutFile` names.
 */
export function precacheFiles(bundle: Rollup.OutputBundle, options: PrecacheOptions): string[] {
  const engineDirs = options.engineDirs.map((directory) => resolve(directory) + sep);
  const leaveOut = options.leaveOut ?? (() => false);
  const fromEngine = (source: string) => {
    const path = resolve(options.root, source.replace(/\?.*$/, ''));
    return engineDirs.some((directory) => path.startsWith(directory)) && !leaveOut(path);
  };
  const warn = options.warn ?? (() => {});
  /** The bundle file a stylesheet URL names, or null for data:, other schemes, fragments and other origins. */
  const cssAsset = (fileName: string, reference: string): string | null => {
    const path = reference.trim().replace(/[?#].*$/, '');
    if (!path || /^[a-z][a-z\d+.-]*:/i.test(path) || path.startsWith('//')) return null;
    if (!path.startsWith('/')) return posix.join(posix.dirname(fileName), path);
    // An absolute URL names a build file only below an absolute base, such as /mb-studio/assets/font.woff2.
    return options.base.startsWith('/') && path.startsWith(options.base) ? path.slice(options.base.length) : path;
  };
  const files = new Set<string>();
  const addCss = (fileName: string) => {
    const css = bundle[fileName];
    if (!css || css.type !== 'asset' || files.has(fileName)) return;
    files.add(fileName);
    // The fonts the stylesheet loads, so the interface keeps its type offline too.
    for (const [, reference] of String(css.source).matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const asset = cssAsset(fileName, reference);
      if (asset === null) continue;
      if (bundle[asset]?.type === 'asset') files.add(asset);
      else warn(`${fileName} loads ${reference}, which is not a file of this build, so it is not precached.`);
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
  for (const source of options.workers ?? []) {
    const name = posix.basename(source.split(sep).join('/')).replace(/\.[^.]+$/, '');
    const escaped = name.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
    // Vite's hash is base64url: letters, digits, `-` and `_`.
    const pattern = new RegExp(`^${escaped}-[\\w-]+\\.js$`);
    const named = (file: string) =>
      [...files].some((listed) => {
        const output = bundle[listed];
        return output?.type === 'chunk' && String(output.code ?? '').includes(file);
      });
    for (const output of Object.values(bundle)) {
      const file = posix.basename(output.fileName);
      if (output.type === 'asset' && !output.originalFileNames.length && pattern.test(file) && named(file)) {
        files.add(output.fileName);
        const code = typeof output.source === 'string' ? output.source : new TextDecoder().decode(output.source);
        for (const loaded of Object.values(bundle)) {
          if (
            loaded.type === 'asset' &&
            !loaded.originalFileNames.length &&
            code.includes(posix.basename(loaded.fileName))
          )
            files.add(loaded.fileName);
        }
      }
    }
  }
  const leaveOutFile = options.leaveOutFile ?? (() => false);
  return [...files].filter((file) => !leaveOutFile(file)).sort();
}
