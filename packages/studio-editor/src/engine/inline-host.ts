// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The inline host (plan 3.3, story E2-34): the page's own instance of the Studio module, for the small synchronous
 * calls of the canvas. The engine worker compiles the module, makes the inline host's calls once and posts the module
 * in `ready`; the page only instantiates it (`startWorkerSdk`), and never compiles it: where `ready` carries no module,
 * the page has no inline host. The host loads the module, because this package depends on neither SDK (E0-16).
 *
 * In E2 the inline host makes one call, `buildInfo`, as it starts. Its resource store, keyed by SHA-256, holds the
 * fonts its calls read (`putResource` takes the media type), and so stays empty until `measureText` arrives in E4;
 * `evaluate` arrives in E3.
 */
import { parseBuildInfo, type SdkBuildInfo, type StudioSdkWasm } from './printer-sdk-adapter.js';

/** A resource the inline host holds: its bytes and media type. */
export interface InlineResource {
  mediaType: string;
  bytes: Uint8Array;
}

export interface InlineHost {
  /** The build of the page's instance of the Studio module. */
  readonly buildInfo: SdkBuildInfo;
  /** The resources the inline host holds, by SHA-256: none in E2. */
  readonly resources: ReadonlyMap<string, InlineResource>;
}

/** Makes the inline host of an initialised instance of the Studio module, and makes the calls it makes as it starts. */
export function createInlineHost(studio: Pick<StudioSdkWasm, 'buildInfo'>): InlineHost {
  return { buildInfo: parseBuildInfo(studio.buildInfo()), resources: new Map() };
}
