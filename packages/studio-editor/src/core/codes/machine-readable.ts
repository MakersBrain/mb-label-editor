// SPDX-License-Identifier: AGPL-3.0-or-later
import { DEFAULT_QR_QUIET_ZONE, type BarcodeElement, type QrElement } from '../../model/model.js';
import { encodeBarcode, encodeQr } from './encoders.js';
import { sdkColour } from '../colour.js';

/** Grey level (0 black, 255 white) the printer turns a colour into, with the SDK's Rec. 709 weights. */
function printedGrey(colour: string | undefined): number {
  const hex = sdkColour(colour) ?? '#000000';
  const channel = (offset: number) => parseInt(hex.slice(offset, offset + 2), 16);
  return (2126 * channel(1) + 7152 * channel(3) + 722 * channel(5)) / 10000;
}

export type MachineReadableElement = BarcodeElement | QrElement;

/** Returns advisory production warnings; export still throws for invalid symbols. */
export function machineReadableWarnings(element: MachineReadableElement): string[] {
  const warnings: string[] = [];
  // The printer prints codes solid: darker than mid-grey as black, anything lighter not at all.
  if (printedGrey(element.color) >= 128)
    warnings.push('This colour is too light for a thermal printer: the code will not print. Use a dark colour.');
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
