// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LabelElement, PathCommand, PathElement, Resource, ShapeElement } from '../model/model.js';
import { shapePathData, shapeVertices } from '../core/geometry/shape-geometry.js';
import { pathSubpaths } from '../core/geometry/canvas-geometry.js';

export type ThermalElement = ShapeElement | PathElement;

/**
 * Elements the printer SDK receives as an SVG drawing: shapes it has no native element for, and
 * native shapes using paint it cannot draw (gradients, patterns, dashes, rounded corners or line
 * ends). Plain shapes stay native so they print exactly as before.
 */
export function printsAsSvg(element: LabelElement): element is ThermalElement {
  if (element.type === 'polygon' || element.type === 'star' || element.type === 'path') return true;
  if (!['rectangle', 'ellipse', 'triangle', 'line'].includes(element.type)) return false;
  const shape = element as ShapeElement;
  return (
    (shape.filled && (!!shape.fillPattern || (shape.fillGradient?.stops.length ?? 0) >= 2)) ||
    (shape.strokeDash !== undefined && shape.strokeDash !== 'solid') ||
    (shape.type === 'rectangle' && (shape.cornerRadius ?? 0) > 0) ||
    (shape.type === 'line' && shape.strokeCap !== undefined && shape.strokeCap !== 'butt')
  );
}

export function thermalSvgResource(element: ThermalElement): Resource {
  const { width, height } = element.transform;
  const fill = element.filled
    ? element.fillPattern
      ? `url(#pattern-${element.id})`
      : element.fillGradient && element.fillGradient.stops.length >= 2
        ? `url(#gradient-${element.id})`
        : escapeXml(element.fillColor ?? 'black')
    : 'none';
  const stroke = escapeXml(element.strokeColor ?? 'black');
  const strokeWidth = Math.max(0, element.strokeWidth);
  const style = `fill="${fill}" stroke="${stroke}" stroke-width="${n(strokeWidth)}" stroke-dasharray="${dash(element.strokeDash)}" stroke-linecap="${element.strokeCap ?? 'butt'}" stroke-linejoin="${element.strokeJoin ?? 'miter'}" opacity="${n(Math.max(0, Math.min(1, element.opacity ?? 1)))}"`;
  const faceFills =
    element.type === 'path' && element.generator?.kind === 'box3d' ? element.generator.faceFills : undefined;
  // Native SDK shapes keep their outline inside the box; so do these.
  const inset = strokeWidth / 2;
  const content =
    element.type === 'rectangle'
      ? `<rect x="${n(inset)}" y="${n(inset)}" width="${n(Math.max(0, width - strokeWidth))}" height="${n(Math.max(0, height - strokeWidth))}" rx="${n(Math.max(0, Math.min(Math.min(width, height) / 2, element.cornerRadius ?? 0)))}" ${style}/>`
      : element.type === 'ellipse'
        ? `<ellipse cx="${n(width / 2)}" cy="${n(height / 2)}" rx="${n(Math.max(0, width / 2 - inset))}" ry="${n(Math.max(0, height / 2 - inset))}" ${style}/>`
        : element.type === 'line'
          ? `<line x1="0" y1="${n(height / 2)}" x2="${n(width)}" y2="${n(height / 2)}" ${style.replace(/^fill="[^"]*"/, 'fill="none"')}/>`
          : element.type === 'triangle'
            ? `<polygon points="${n(width / 2)},0 ${n(width)},${n(height)} 0,${n(height)}" ${style}/>`
            : element.type === 'path'
              ? faceFills?.length
                ? pathSubpaths(element.commands)
                    .map(
                      (commands, index) =>
                        `<path d="${pathData(commands, width, height)}" fill="${escapeXml(faceFills[index] ?? 'none')}" stroke="${stroke}" stroke-width="${n(strokeWidth)}" stroke-linecap="${element.strokeCap ?? 'butt'}" stroke-linejoin="${element.strokeJoin ?? 'miter'}"/>`,
                    )
                    .join('')
                : `<path d="${pathData(element.commands, width, height)}" fill-rule="${element.fillRule ?? 'nonzero'}" ${style}/>`
              : (element.rounded ?? 0) > 0
                ? `<path d="${shapePathData(element, width, height)}" ${style}/>`
                : `<polygon points="${polygonPoints(element as ShapeElement & { type: 'polygon' | 'star' })}" ${style}/>`;
  const gradient =
    element.fillGradient && element.fillGradient.stops.length >= 2
      ? element.fillGradient.type === 'radial'
        ? `<radialGradient id="gradient-${element.id}" cx="50%" cy="50%" r="50%">${gradientStops(element.fillGradient.stops)}</radialGradient>`
        : `<linearGradient id="gradient-${element.id}" x1="0%" y1="0%" x2="100%" y2="0%" gradientTransform="rotate(${n(element.fillGradient.angle)} .5 .5)">${gradientStops(element.fillGradient.stops)}</linearGradient>`
      : '';
  const pattern = element.fillPattern ? thermalPattern(element) : '';
  const defs = `${gradient}${pattern}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(width)} ${n(height)}" width="${n(width)}mm" height="${n(height)}mm"><defs>${defs}</defs>${content}</svg>`;
  return svgResource(element, svg);
}

export function svgResource(element: LabelElement, svg: string): Resource {
  const bytes = new TextEncoder().encode(svg);
  return {
    id: `thermal-svg-${element.id}`,
    name: `${element.name}.svg`,
    mimeType: 'image/svg+xml',
    sha256: sha256Hex(bytes),
    data: base64(bytes),
  };
}

function polygonPoints(element: ShapeElement & { type: 'polygon' | 'star' }): string {
  return shapeVertices(element)
    .map(([x, y]) => `${n(x * element.transform.width)},${n(y * element.transform.height)}`)
    .join(' ');
}

function pathData(commands: PathCommand[], width: number, height: number): string {
  return commands
    .map((command) => {
      if (command.kind === 'Z') return 'Z';
      const values = command.values.map((value, index) => n(value * (index % 2 ? height : width)));
      return `${command.kind}${values.join(' ')}`;
    })
    .join(' ');
}

function n(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}
function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}
function dash(value: ThermalElement['strokeDash']): string {
  return value === 'dashed' ? '3 2' : value === 'dotted' ? '0.6 1.4' : 'none';
}
function gradientStops(stops: NonNullable<PathElement['fillGradient']>['stops']): string {
  return stops
    .map(
      (stop) =>
        `<stop offset="${n(Math.max(0, Math.min(1, stop.offset)) * 100)}%" stop-color="${escapeXml(stop.color)}" stop-opacity="${n(Math.max(0, Math.min(1, stop.opacity ?? 1)))}"/>`,
    )
    .join('');
}
function thermalPattern(element: ThermalElement): string {
  const pattern = element.fillPattern!;
  const scale = Math.max(0.5, Math.min(20, pattern.scale));
  const foreground = escapeXml(pattern.foreground);
  const background = escapeXml(pattern.background);
  const content =
    pattern.type === 'dots'
      ? `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><circle cx="${n(scale / 2)}" cy="${n(scale / 2)}" r="${n(scale * 0.12)}" fill="${foreground}"/>`
      : pattern.type === 'diagonal'
        ? `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><path d="M0 ${n(scale)}L${n(scale)} 0" stroke="${foreground}" stroke-width="${n(scale * 0.2)}"/>`
        : `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><path d="M0 0H${n(scale)}M0 0V${n(scale)}" stroke="${foreground}" stroke-width="${n(scale * 0.1)}"/>`;
  return `<pattern id="pattern-${element.id}" patternUnits="userSpaceOnUse" width="${n(scale)}" height="${n(scale)}">${content}</pattern>`;
}
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function sha256Hex(input: Uint8Array): string {
  const constants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
    0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
    0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
    0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
    0xc67178f2,
  ];
  const bitLength = input.length * 8;
  const padded = new Uint8Array(((input.length + 9 + 63) >> 6) << 6);
  padded.set(input);
  padded[input.length] = 0x80;
  new DataView(padded.buffer).setUint32(padded.length - 4, bitLength, false);
  let [a, b, c, d, e, f, g, h] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const rotr = (value: number, shift: number) => (value >>> shift) | (value << (32 - shift));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = new Uint32Array(64);
    for (let index = 0; index < 16; index++)
      words[index] = new DataView(padded.buffer, offset + index * 4, 4).getUint32(0, false);
    for (let index = 16; index < 64; index++) {
      const s0 = rotr(words[index - 15], 7) ^ rotr(words[index - 15], 18) ^ (words[index - 15] >>> 3);
      const s1 = rotr(words[index - 2], 17) ^ rotr(words[index - 2], 19) ^ (words[index - 2] >>> 10);
      words[index] = (words[index - 16] + s0 + words[index - 7] + s1) >>> 0;
    }
    let [aa, bb, cc, dd, ee, ff, gg, hh] = [a, b, c, d, e, f, g, h];
    for (let index = 0; index < 64; index++) {
      const s1 = rotr(ee, 6) ^ rotr(ee, 11) ^ rotr(ee, 25);
      const choose = (ee & ff) ^ (~ee & gg);
      const temp1 = (hh + s1 + choose + constants[index] + words[index]) >>> 0;
      const s0 = rotr(aa, 2) ^ rotr(aa, 13) ^ rotr(aa, 22);
      const majority = (aa & bb) ^ (aa & cc) ^ (bb & cc);
      const temp2 = (s0 + majority) >>> 0;
      [hh, gg, ff, ee, dd, cc, bb, aa] = [gg, ff, ee, (dd + temp1) >>> 0, cc, bb, aa, (temp1 + temp2) >>> 0];
    }
    [a, b, c, d, e, f, g, h] = [
      (a + aa) >>> 0,
      (b + bb) >>> 0,
      (c + cc) >>> 0,
      (d + dd) >>> 0,
      (e + ee) >>> 0,
      (f + ff) >>> 0,
      (g + gg) >>> 0,
      (h + hh) >>> 0,
    ];
  }
  return [a, b, c, d, e, f, g, h].map((value) => value.toString(16).padStart(8, '0')).join('');
}
