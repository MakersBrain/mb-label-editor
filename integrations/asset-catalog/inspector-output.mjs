// SPDX-License-Identifier: AGPL-3.0-or-later
import { PDFDocument, grayscale } from 'pdf-lib';
export * from './inspector-tools.mjs';

// Embed each record once, even when it fills many cells or pages.
export async function sheetPdf(plan, renderRow) {
  const pdf = await PDFDocument.create();
  const pt = 72 / 25.4,
    width = plan.w * pt,
    height = plan.h * pt;
  const images = new Map();
  for (let i = 0; i < plan.pages; i++) {
    const page = pdf.addPage([plan.width * pt, plan.height * pt]);
    for (const cell of plan.cells(i)) {
      if (cell.row === null) continue;
      if (!images.has(cell.row)) {
        const canvas = renderRow(cell.row);
        const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!png) throw Error('Could not render a sheet label.');
        images.set(cell.row, await pdf.embedPng(await png.arrayBuffer()));
      }
      const box = { x: cell.x * pt, y: (plan.height - cell.y - plan.h) * pt, width, height };
      page.drawImage(images.get(cell.row), box);
      if (plan.lines) page.drawRectangle({ ...box, borderWidth: 0.3, borderColor: grayscale(0.65) });
    }
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

// The PNG encoder in the browser may omit pHYs or set it to the screen DPI.
// Put one physical resolution chunk after IHDR and retain the encoded pixels.
function densityChunk(dpi) {
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([112, 72, 89, 115], 4); // pHYs
  const pixelsPerMeter = Math.round(dpi / 0.0254);
  view.setUint32(8, pixelsPerMeter);
  view.setUint32(12, pixelsPerMeter);
  chunk[16] = 1;
  let crc = -1;
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(17, ~crc);
  return chunk;
}

function pngWithDensity(bytes, dpi) {
  const view = new DataView(bytes);
  const parts = [bytes.slice(0, 33), densityChunk(dpi)];
  for (let i = 33; i < bytes.byteLength;) {
    const next = i + view.getUint32(i) + 12;
    if (view.getUint32(i + 4) !== 0x70485973) parts.push(bytes.slice(i, next));
    i = next;
  }
  return new Blob(parts, { type: 'image/png' });
}

// Trace each run of ink at output resolution so SVG consumers never need the
// installed fonts or access to the user's imported images.
function dotPaths(canvas, w, h) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const rows = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/>`,
  ];
  for (let y = 0; y < height; y++) {
    let path = '';
    for (let x = 0; x < width;) {
      const start = x;
      while (x < width && !data[4 * (y * width + x)]) x++;
      if (x > start) path += `M${start} ${y}h${x - start}v1H${start}z`;
      x++;
    }
    if (path) rows.push(`<path d="${path}"/>`);
  }
  rows.push('</svg>');
  return new Blob(rows, { type: 'image/svg+xml' });
}

export async function exportLabel(canvas, { format, dpi, w, h }) {
  if (format === 'SVG') return dotPaths(canvas, w, h);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw Error('Could not render the label.');
  const bytes = await png.arrayBuffer();
  if (format === 'PNG') return pngWithDensity(bytes, dpi);
  const pdf = await PDFDocument.create();
  const width = (w * 72) / 25.4,
    height = (h * 72) / 25.4;
  const page = pdf.addPage([width, height]);
  page.drawImage(await pdf.embedPng(bytes), { x: 0, y: 0, width, height });
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
