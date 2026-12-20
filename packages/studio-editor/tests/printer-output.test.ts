// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { continuousLimitsForPrinter, GENERIC_CONTINUOUS_LIMITS } from '../src/output/continuous-media.js';
import type { PrinterDefinition } from '../src/engine/sdk-types.js';

const printer: PrinterDefinition = {
  id: 'test',
  displayName: 'Test',
  dpi: 203,
  protocols: [],
  media: { minWidth: 12, maxWidth: 62, minHeight: 10, maxHeight: 500 },
};
const continuous = {
  supported: true,
  minimumLengthMm: 25,
  maximumLengthMm: 1000,
  minimumExtraFeedMm: 0,
  maximumExtraFeedMm: 100,
  cutModes: [],
  automaticCutter: true,
  supportsChainedRaster: true,
};

describe('printer output length policy', () => {
  it.each([
    { name: 'generic export', printer: undefined, expected: GENERIC_CONTINUOUS_LIMITS },
    {
      name: 'media fallback',
      printer,
      expected: { minimumLengthMm: 10, maximumLengthMm: 500, source: 'printer', printerModel: 'test' },
    },
    {
      name: 'qualified roll',
      printer: { ...printer, continuousMedia: continuous },
      expected: { minimumLengthMm: 25, maximumLengthMm: 1000, source: 'printer', printerModel: 'test' },
    },
    {
      name: 'unqualified roll retains limits for separate capability validation',
      printer: { ...printer, continuousMedia: { ...continuous, supported: false } },
      expected: { minimumLengthMm: 25, maximumLengthMm: 1000, source: 'printer', printerModel: 'test' },
    },
  ])('$name', ({ printer, expected }) => {
    const before = structuredClone(printer);
    expect(continuousLimitsForPrinter(printer)).toEqual(expected);
    expect(printer).toEqual(before);
  });
});
