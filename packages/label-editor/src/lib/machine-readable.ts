// SPDX-License-Identifier: AGPL-3.0-or-later
import { DEFAULT_QR_QUIET_ZONE, type BarcodeElement, type QrElement } from './model.js';
import { encodeBarcode, encodeQr } from './encoders.js';

export type MachineReadableElement = BarcodeElement | QrElement;

/** Returns advisory production warnings; export still throws for invalid symbols. */
export function machineReadableWarnings(element: MachineReadableElement): string[] {
  const warnings: string[] = [];
  if (element.type === 'barcode') {
    try {
      encodeBarcode(element.value, element.symbology);
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
    if (element.transform.height < 8)
      warnings.push('Barcode height is under 8 mm; verify scan reliability on the target printer.');
    if (element.transform.width < 20)
      warnings.push('Barcode width is under 20 mm; verify bar-width and quiet-zone readability.');
  } else {
    try {
      encodeQr(element.value, element.errorCorrection);
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
    }
    if (Math.min(element.transform.width, element.transform.height) < 10)
      warnings.push('QR size is under 10 mm; verify scan reliability on the target printer.');
    if ((element.quietZone ?? DEFAULT_QR_QUIET_ZONE) < 2)
      warnings.push('QR quiet zone is under 2 modules; 4 modules is the standard.');
  }
  return warnings;
}
