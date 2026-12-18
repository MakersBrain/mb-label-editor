// SPDX-License-Identifier: AGPL-3.0-or-later
import { encodeQr } from './encoders.js';
import { DEFAULT_QR_QUIET_ZONE, type QrElement } from './model.js';
import { svgResource } from './thermal-svg.js';

/** Match the CLI's nearest-neighbour scaling without blurring individual modules. */
export function thermalQrResource(element: QrElement, dots: number) {
  const { size, data } = encodeQr(element.value, element.errorCorrection);
  const margin = element.quietZone ?? DEFAULT_QR_QUIET_ZONE;
  const total = size + 2 * margin;
  if (dots < total) {
    throw new Error(`QR code needs at least ${total} printer dots. Enlarge the box or shorten the data.`);
  }
  // Snap shared edges, not module widths. The last edge lands exactly on the box.
  const edge = (i: number) => Math.round(((i + margin) * dots) / total);
  let path = '';
  for (let y = 0; y < size; y++) {
    const top = edge(y);
    const height = edge(y + 1) - top;
    for (let x = 0; x < size; x++) {
      if (!data[y * size + x]) continue;
      const left = edge(x);
      while (x + 1 < size && data[y * size + x + 1]) x++;
      const width = edge(x + 1) - left;
      path += `M${left} ${top}h${width}v${height}h-${width}z`;
    }
  }
  return svgResource(
    element,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dots}" height="${dots}"><path d="${path}"/></svg>`,
  );
}
