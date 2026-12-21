// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The sources layer: asset sources and their registry, the asset catalogue and its client, external resource
 * providers, fonts, and the `AssetLibrary` port to the browser asset library.
 *
 * The generated OpenAPI schema types stay internal: the asset catalog client is the public API.
 */
export * from './asset-chooser.js';
export * from './asset-insert.js';
export * from './asset-placement.js';
export * from './browser.js';
export * from './catalogue.js';
export * from './external.js';
export * from './library.js';
export * from './memory-source.js';
export * from './registry.js';
export * from './types.js';
export * from './asset-catalog/client.js';
export * from './external-resources/asset-catalog-provider.js';
export * from './external-resources/manager.js';
export * from './external-resources/settings.js';
export * from './external-resources/types.js';
export * from './fonts/bundled-fonts.js';
export * from './fonts/fonts.js';
