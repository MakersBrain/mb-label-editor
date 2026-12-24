// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  PRINT_PRODUCT_KINDS,
  PRINT_PRODUCTS,
  PRINT_REGIONS,
  preferredPrintRegion,
  printProductSizes,
} from '../src/core/print-products.js';

const sizes = (id: string) => {
  const product = PRINT_PRODUCTS.find((item) => item.id === id);
  if (!product) throw new Error(`No product ${id}`);
  const { bleed, safe } = printProductSizes(product);
  return { bleed: bleed.map((value) => +value.toFixed(3)), safe: safe.map((value) => +value.toFixed(3)) };
};

describe('print products', () => {
  it('has unique ids and a listed region and kind for each', () => {
    expect(new Set(PRINT_PRODUCTS.map((product) => product.id)).size).toBe(PRINT_PRODUCTS.length);
    for (const product of PRINT_PRODUCTS) {
      expect(PRINT_REGIONS.map((region) => region.id)).toContain(product.region);
      expect(PRINT_PRODUCT_KINDS.map((kind) => kind.id)).toContain(product.kind);
    }
  });

  it('offers cards, flyers and stickers in every country', () => {
    for (const { id } of PRINT_REGIONS)
      for (const kind of ['card', 'flyer', 'sticker'])
        expect(PRINT_PRODUCTS.some((product) => product.region === id && product.kind === kind)).toBe(true);
  });

  it('keeps a bleed past the edge and a safe box inside it, and round products as wide as they are high', () => {
    for (const product of PRINT_PRODUCTS) {
      expect(product.bleed).toBeGreaterThan(0);
      expect(product.safe).toBeGreaterThan(0);
      expect(Math.min(...printProductSizes(product).safe)).toBeGreaterThan(15);
      if (product.shape === 'round') expect(product.width).toBe(product.height);
    }
  });

  // As the templates' panels show them on 2026-12-24.
  it('gives the bleed and safe sizes of the templates', () => {
    expect(sizes('vistaprint-fr-card-standard')).toEqual({ bleed: [88, 58], safe: [82, 52] });
    expect(sizes('vistaprint-fr-card-square')).toEqual({ bleed: [69, 69], safe: [61, 61] });
    expect(sizes('vistaprint-fr-flyer-a5')).toEqual({ bleed: [151, 213], safe: [145, 207] });
    expect(sizes('vistaprint-gb-card-slim')).toEqual({ bleed: [89, 44], safe: [81, 36] });
    expect(sizes('vistaprint-us-card-standard')).toEqual({ bleed: [91.9, 53.8], safe: [85.9, 47.8] });
    expect(sizes('vistaprint-fr-tag-rectangle-89x51')).toEqual({ bleed: [91.9, 53.8], safe: [85.3, 47.2] });
    expect(sizes('vistaprint-us-sticker-round-2')).toEqual({ bleed: [53.98, 53.98], safe: [44.44, 44.44] });
    expect(sizes('vistaprint-us-flyer-8.5x11')).toEqual({ bleed: [218.9, 282.4], safe: [212.9, 276.4] });
  });

  it('starts at the country of the first language it knows', () => {
    expect(preferredPrintRegion(['fr-FR', 'en-US'])).toBe('FR');
    expect(preferredPrintRegion(['de-DE', 'en-US'])).toBe('US');
    expect(preferredPrintRegion(['en-GB'])).toBe('GB');
    expect(preferredPrintRegion([])).toBe('FR');
  });
});
