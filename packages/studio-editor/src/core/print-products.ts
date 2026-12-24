// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Sizes a print shop takes artwork at: the finished (trim) size, the bleed past it and the safe inset inside it.
 *
 * VistaPrint's are read from the templates of each product's "Specs & Templates" panel on vistaprint.fr,
 * vistaprint.co.uk and vistaprint.com, on 2026-12-24. They are not its guide pages' figures, which differ: the French
 * guide gives a square card 68 mm with bleed, the template 69 mm. Bleed and inset are the same on every side of all of
 * them. Only the measures are here, none of VistaPrint's files. A product that can be ordered upright or on its side is
 * listed one way only.
 */
import type { Millimetres } from '../model/model.js';

export type PrintRegion = 'FR' | 'GB' | 'US';
export type PrintProductKind = 'card' | 'flyer' | 'postcard' | 'sticker' | 'label' | 'tag' | 'thank-you';
export interface PrintProduct {
  /** Stable: `vistaprint-fr-card-standard`. */
  id: string;
  region: PrintRegion;
  kind: PrintProductKind;
  name: string;
  /** The finished piece, after cutting. */
  width: Millimetres;
  height: Millimetres;
  /** Artwork past the trim edge, on every side. */
  bleed: Millimetres;
  /** How far inside the trim edge text must stay, on every side. */
  safe: Millimetres;
  /** Absent: a rectangle. */
  shape?: 'round';
}

export const PRINT_REGIONS: readonly { id: PrintRegion; name: string }[] = [
  { id: 'FR', name: 'France' },
  { id: 'GB', name: 'United Kingdom' },
  { id: 'US', name: 'United States' },
];
export const PRINT_PRODUCT_KINDS: readonly { id: PrintProductKind; name: string }[] = [
  { id: 'card', name: 'Business cards' },
  { id: 'flyer', name: 'Flyers' },
  { id: 'postcard', name: 'Postcards' },
  { id: 'thank-you', name: 'Thank-you cards' },
  { id: 'sticker', name: 'Stickers' },
  { id: 'label', name: 'Product labels' },
  { id: 'tag', name: 'Hang tags' },
];

/** Id suffix, name, trim width and height, bleed, safe inset. */
type Row = readonly [
  id: string,
  name: string,
  width: number,
  height: number,
  bleed: number,
  safe: number,
  shape?: 'round',
];
function products(region: PrintRegion, kind: PrintProductKind, rows: readonly Row[]): PrintProduct[] {
  return rows.map(([id, name, width, height, bleed, safe, shape]) => ({
    id: `vistaprint-${region.toLowerCase()}-${kind}-${id}`,
    region,
    kind,
    name,
    width,
    height,
    bleed,
    safe,
    ...(shape ? { shape } : {}),
  }));
}
const METRIC_CARDS: readonly Row[] = [
  ['standard', 'Business card', 85, 55, 1.5, 1.5],
  ['square', 'Square business card', 65, 65, 2, 2],
  ['slim', 'Slim business card', 85, 40, 2, 2],
];
const METRIC_FLYERS: readonly Row[] = [
  ['a7', 'A7 flyer', 74, 105, 1.5, 1.5],
  ['a6', 'A6 flyer', 105, 148, 1.5, 1.5],
  ['a5', 'A5 flyer', 148, 210, 1.5, 1.5],
  ['dl', 'DL flyer', 99, 210, 1.5, 1.5],
  ['a4', 'A4 flyer', 210, 297, 1.5, 1.5],
  ['a3', 'A3 flyer', 297, 420, 1.5, 1.5],
  ['square-148', 'Square flyer', 148, 148, 3, 3],
  ['square-210', 'Large square flyer', 210, 210, 3, 3],
];
const METRIC_POSTCARDS: readonly Row[] = [
  ['a6', 'A6 postcard', 148, 105, 1.5, 1.5],
  ['a5', 'A5 postcard', 210, 148, 1.5, 1.5],
  ['dl', 'DL postcard', 210, 99, 1.5, 1.5],
  ['square-148', 'Square postcard', 148, 148, 3, 3],
  ['square-210', 'Large square postcard', 210, 210, 3, 3],
];
const METRIC_STICKERS: readonly Row[] = [
  ['round-50', 'Round sticker', 50, 50, 2, 2, 'round'],
  ['round-70', 'Round sticker', 70, 70, 2, 2, 'round'],
  ['round-100', 'Round sticker', 100, 100, 2, 2, 'round'],
  ['square-50', 'Square sticker', 50, 50, 2, 2],
  ['square-70', 'Square sticker', 70, 70, 2, 2],
  ['square-100', 'Square sticker', 100, 100, 2, 2],
  ['rectangle-74x53', 'Rectangular sticker', 74, 53, 2, 2],
  ['rectangle-100x50', 'Rectangular sticker', 100, 50, 2, 2],
  ['rectangle-105x74', 'Rectangular sticker', 105, 74, 2, 2],
  ['rectangle-120x100', 'Rectangular sticker', 120, 100, 2, 2],
];
const METRIC_LABELS: readonly Row[] = [
  ['round-25', 'Round label', 25, 25, 2.5, 2.5, 'round'],
  ['round-50', 'Round label', 50, 50, 2.5, 2.5, 'round'],
  ['round-76', 'Round label', 76.2, 76.2, 2.5, 2.5, 'round'],
  ['round-100', 'Round label', 100, 100, 1.5, 1.5, 'round'],
  ['rounded-68x21', 'Rounded rectangular label', 67.7, 21, 1.5, 1.5],
  ['rounded-87x49', 'Rounded rectangular label', 87, 49, 1.5, 1.5],
];
/** VistaPrint names the last one 5 x 10 cm; its template is 100 x 55 mm. */
const METRIC_TAGS: readonly Row[] = [
  ['square-51', 'Rounded square tag', 50.8, 50.8, 1.5, 1.5],
  ['square-65', 'Rounded square tag', 65, 65, 2, 3],
  ['rectangle-76x51', 'Rectangular tag', 76.2, 50.8, 1.5, 1.8],
  ['rectangle-89x51', 'Rectangular tag', 88.9, 50.8, 1.5, 1.8],
  ['rectangle-100x55', 'Rectangular tag', 100, 55, 2, 3],
];
export const PRINT_PRODUCTS: readonly PrintProduct[] = [
  ...products('FR', 'card', METRIC_CARDS),
  ...products('FR', 'flyer', METRIC_FLYERS),
  ...products('FR', 'postcard', METRIC_POSTCARDS),
  ...products('FR', 'sticker', METRIC_STICKERS),
  ...products('FR', 'label', METRIC_LABELS),
  ...products('FR', 'tag', METRIC_TAGS),
  ...products('GB', 'card', METRIC_CARDS),
  ...products('GB', 'flyer', METRIC_FLYERS),
  ...products('GB', 'postcard', METRIC_POSTCARDS),
  ...products('GB', 'sticker', METRIC_STICKERS),
  ...products('GB', 'label', METRIC_LABELS),
  ...products('GB', 'tag', METRIC_TAGS),
  ...products('US', 'card', [
    ['standard', 'Business card', 88.9, 50.8, 1.5, 1.5],
    ['square', 'Square business card', 63.675, 63.675, 1.5, 1.5],
  ]),
  ...products('US', 'flyer', [
    ['2.5x4', '2.5 × 4 in flyer', 63.5, 101.6, 3.175, 3.175],
    ['4x6', '4 × 6 in flyer', 101.6, 152.4, 1.5, 1.5],
    ['4.2x5.5', '4.2 × 5.5 in flyer', 107, 139, 1.5, 1.5],
    ['5x7', '5 × 7 in flyer', 127, 177.8, 1.5, 1.5],
    ['5.5x8.5', '5.5 × 8.5 in flyer', 139, 216, 1.5, 1.5],
    ['3.75x8.25', '3.75 × 8.25 in flyer', 95, 210, 1.5, 1.5],
    ['8.5x11', '8.5 × 11 in flyer', 215.9, 279.4, 1.5, 1.5],
    ['8.5x14', '8.5 × 14 in flyer', 215.9, 355.6, 1.5, 1.5],
    ['11x17', '11 × 17 in flyer', 280, 432, 3, 3],
    ['6x6', '6 × 6 in flyer', 152, 152, 3, 3],
    ['8x8', '8 × 8 in flyer', 203, 203, 3, 3],
  ]),
  ...products('US', 'postcard', [
    ['4x4', '4 × 4 in postcard', 101.6, 101.6, 1.5, 1.5],
    ['4.2x5.5', '4.2 × 5.5 in postcard', 139, 107, 1.5, 1.5],
    ['4x6', '4 × 6 in postcard', 152.4, 101.6, 1.5, 1.5],
    ['5x7', '5 × 7 in postcard', 177.8, 127, 1.5, 1.5],
    ['5.5x8.5', '5.5 × 8.5 in postcard', 216, 139, 1.5, 1.5],
    ['6x6', '6 × 6 in postcard', 152, 152, 3, 3],
    ['6x9', '6 × 9 in postcard', 228, 152, 3, 3],
    ['6x11', '6 × 11 in postcard', 279.4, 152.4, 1.5, 1.5],
  ]),
  ...products('US', 'sticker', [
    ['round-1.5', '1.5 in round sticker', 38.1, 38.1, 1.59, 3.18, 'round'],
    ['round-2', '2 in round sticker', 50.8, 50.8, 1.59, 3.18, 'round'],
    ['round-2.5', '2.5 in round sticker', 63.5, 63.5, 1.59, 3.18, 'round'],
    ['round-3', '3 in round sticker', 76.2, 76.2, 1.59, 3.18, 'round'],
    ['round-4', '4 in round sticker', 101.6, 101.6, 1.59, 3.18, 'round'],
    ['square-1.5', '1.5 in square sticker', 38.1, 38.1, 1.59, 3.18],
    ['square-2', '2 in square sticker', 50.8, 50.8, 1.59, 3.18],
    ['square-2.5', '2.5 in square sticker', 63.5, 63.5, 1.59, 3.18],
    ['square-3', '3 in square sticker', 76.2, 76.2, 1.59, 3.18],
    ['square-4', '4 in square sticker', 101.6, 101.6, 1.59, 3.18],
    ['rectangle-3x2', '3 × 2 in rectangular sticker', 76.2, 50.8, 1.59, 3.18],
    ['rectangle-4x3', '4 × 3 in rectangular sticker', 101.6, 76.2, 1.59, 3.18],
    ['rectangle-5x3', '5 × 3 in rectangular sticker', 127, 76.2, 1.59, 3.18],
  ]),
  ...products('US', 'label', [
    ['round-1', '1 in round label', 25.4, 25.4, 1.5, 1.5, 'round'],
    ['round-2.5', '2.5 in round label', 63.5, 63.5, 1.5, 1.5, 'round'],
    ['round-3', '3 in round label', 76.2, 76.2, 2.5, 2.5, 'round'],
    ['round-3.5', '3.5 in round label', 88.9, 88.9, 1.5, 1.5, 'round'],
    ['round-4', '4 in round label', 101.6, 101.6, 1.5, 1.5, 'round'],
  ]),
  ...products('US', 'thank-you', [['4x5.5', '4 × 5.5 in thank-you card', 139, 107, 1.5, 1.5]]),
];

/** The whole artwork, bleed included, and the box text must stay in: width and height in millimetres. */
export function printProductSizes(product: PrintProduct): Record<'bleed' | 'safe', readonly [number, number]> {
  const grown = (by: number) => [product.width + by * 2, product.height + by * 2] as const;
  return { bleed: grown(product.bleed), safe: grown(-product.safe) };
}
/** The country to offer first, from the browser's languages in order: `fr`, `fr-CA` and `de` are nearest to France. */
export function preferredPrintRegion(languages: readonly string[]): PrintRegion {
  for (const language of languages) {
    if (/^en-US$/i.test(language)) return 'US';
    if (/^en\b/i.test(language)) return 'GB';
    if (/^fr\b/i.test(language)) return 'FR';
  }
  return 'FR';
}
