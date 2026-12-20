// SPDX-License-Identifier: AGPL-3.0-or-later
import * as opentype from 'opentype.js';

type OpenType = typeof import('opentype.js');
/**
 * Bundlers load opentype.js's ES build, whose functions are named exports; plain Node loads its
 * CommonJS build, whose functions sit on the default export. Either way, the same functions.
 */
const library = ((opentype as unknown as { default?: OpenType }).default ?? opentype) as OpenType;
export const parseFont: OpenType['parse'] = (...args) => library.parse(...args);
