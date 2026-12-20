// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MediaPreset, PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';

/** One printer's label stock, as its SDK reports it. */
export interface StockGroup {
  printer: PrinterDefinition;
  presets: MediaPreset[];
}

/**
 * Preset ids repeat across shapes (Phomemo lists `30x15` as a roll and as die-cut labels), so the id and shape
 * together name a preset.
 */
export const presetKey = (preset: MediaPreset) => `${preset.id}:${preset.shape}`;

/** Presets the printer can print: continuous stock only where the printer supports continuous media. */
export const printablePresets = (printer: PrinterDefinition, presets: readonly MediaPreset[]) =>
  presets.filter((preset) => preset.shape !== 'continuous' || !!printer.continuousMedia?.supported);

/**
 * Label stock for every printer, the preferred printer first, so a size can be looked up before a printer is chosen.
 * Printers without printable presets, or whose lookup fails, are left out.
 */
export async function loadStockGroups(
  sdk: Pick<PrinterSdk, 'mediaPresets'>,
  printers: readonly PrinterDefinition[],
  preferredId = '',
): Promise<StockGroup[]> {
  const lookup = sdk.mediaPresets?.bind(sdk);
  if (!lookup) return [];
  const groups = await Promise.all(
    printers.map(async (printer) => ({
      printer,
      presets: printablePresets(printer, await lookup(printer).catch(() => [] as MediaPreset[])),
    })),
  );
  const seen = new Set<string>();
  return groups
    .filter((group) => group.presets.length && !seen.has(group.printer.id) && seen.add(group.printer.id))
    .sort((a, b) => Number(b.printer.id === preferredId) - Number(a.printer.id === preferredId));
}

/** Option value for a preset in a list that spans printers. */
export const stockKey = (printer: PrinterDefinition, preset: MediaPreset) => `${printer.id}/${presetKey(preset)}`;

export function findStock(groups: readonly StockGroup[], key: string) {
  for (const group of groups)
    for (const preset of group.presets)
      if (stockKey(group.printer, preset) === key) return { printer: group.printer, preset };
  return undefined;
}

/** Readable size for a preset; stock without a fixed length shows its width only. */
export const stockSize = (preset: MediaPreset) =>
  preset.heightMm
    ? `${preset.widthMm} × ${preset.heightMm} mm`
    : `${preset.widthMm} mm ${preset.shape === 'continuous' ? 'continuous' : 'wide'}`;
