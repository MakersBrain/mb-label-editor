// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  DEFAULT_QR_QUIET_ZONE,
  isEffectivelyVisible,
  type LabelDocument,
  type LabelElement,
  type Resource,
} from '../model/model.js';
import { encodeBarcode, encodeQr } from '../core/codes/encoders.js';
import { elementRootBounds } from '../core/geometry/zones.js';
import { shapePathData, shapeVertices } from '../core/geometry/shape-geometry.js';
import { pathSubpaths } from '../core/geometry/canvas-geometry.js';
import { elementRuns, resolveRun, runLines } from '../core/text/text-runs.js';
import type { Bounds, TextElement, TextRun } from '../model/model.js';

/** Builds a self-contained, physical-size SVG from an editor document. */
export function exportSvg(
  document: LabelDocument,
  options: {
    templateSource?: LabelDocument;
    /** Millimetres drawn past the trim edge on every side. Absent: the page ends at the trim edge. */
    bleed?: number;
    /** Draws a text element in its box (label millimetres) instead of the plain `<text>`. Not asked for text on a path. */
    text?: (element: TextElement, box: Bounds) => string;
    /** Style sheet of the file, such as the faces its text uses. Written as is. */
    css?: string;
  } = {},
): Uint8Array {
  const bleed = Math.max(0, options.bleed ?? 0);
  const page = {
    x: -bleed,
    y: -bleed,
    width: document.media.width + bleed * 2,
    height: document.media.height + bleed * 2,
  };
  const pageRect = `${bleed ? ` x="${n(page.x)}" y="${n(page.y)}"` : ''} width="${n(page.width)}" height="${n(page.height)}"`;
  const resources = new Map(document.resources.map((resource) => [resource.id, resource]));
  const sourceById = new Map((options.templateSource?.elements ?? []).map((element) => [element.id, element]));
  const visible = document.elements
    .filter(
      (element): element is Exclude<LabelElement, { type: 'group' }> =>
        element.type !== 'group' && isEffectivelyVisible(document, element),
    )
    .sort((a, b) => a.zIndex - b.zIndex);
  const background = document.media.background
    ? `<rect data-mb="background"${pageRect} fill="${escapeXml(document.media.background)}"/>`
    : '';
  const body = `${background}${visible.map((element) => renderElement(document, element, resources, sourceById.get(element.id), options.text)).join('')}${document.media.registrationMarks ? registrationMarks(document.media.width, document.media.height) : ''}`;
  const clip = document.media.shape === 'round' ? ' clip-path="url(#media-clip)"' : '';
  const defs = `${options.css ? `<style>${options.css}</style>` : ''}${
    document.media.shape === 'round'
      ? `<clipPath id="media-clip"><rect${pageRect} rx="${n(Math.min(page.width, page.height) / 2)}"/></clipPath>`
      : ''
  }${visible.flatMap((element) => gradientDefinition(element)).join('')}${visible.flatMap((element) => patternDefinition(element)).join('')}${visible.flatMap((element) => textPathDefinition(document, element)).join('')}`;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n(page.width)}mm" height="${n(page.height)}mm" viewBox="${n(page.x)} ${n(page.y)} ${n(page.width)} ${n(page.height)}">${defs}<g${clip}>${body}</g></svg>\n`;
  return new TextEncoder().encode(svg);
}

function renderElement(
  document: LabelDocument,
  element: Exclude<LabelElement, { type: 'group' }>,
  resources: Map<string, Resource>,
  source?: LabelElement,
  drawText?: (element: TextElement, box: Bounds) => string,
): string {
  const { x, y, width, height } = elementRootBounds(document, element);
  const transform = `transform="rotate(${n(element.transform.rotation)} ${n(x + width / 2)} ${n(y + height / 2)})" opacity="${n(Math.max(0, Math.min(1, element.opacity ?? 1)))}"`;
  const stroke =
    element.type === 'line' || 'strokeWidth' in element
      ? `stroke="${escapeXml(element.strokeColor ?? 'black')}" stroke-width="${n(element.strokeWidth)}" stroke-dasharray="${dashArray(element.strokeDash)}" stroke-linecap="${element.strokeCap ?? 'butt'}" stroke-linejoin="${element.strokeJoin ?? 'miter'}"`
      : '';
  const fill = 'filled' in element && element.filled ? fillPaint(element) : 'none';
  const shape = (content: string, extra = '') => `<g ${transform} ${extra}>${content}</g>`;
  if (element.type === 'rectangle')
    return shape(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" rx="${n(Math.max(0, Math.min(Math.min(width, height) / 2, element.cornerRadius ?? 0)))}" fill="${fill}" ${stroke}/>`,
    );
  if (element.type === 'ellipse')
    return shape(
      `<ellipse cx="${n(x + width / 2)}" cy="${n(y + height / 2)}" rx="${n(width / 2)}" ry="${n(height / 2)}" fill="${fill}" ${stroke}/>`,
    );
  if (element.type === 'line')
    return shape(
      `<line x1="${n(x)}" y1="${n(y + height / 2)}" x2="${n(x + width)}" y2="${n(y + height / 2)}" fill="none" ${stroke}/>`,
    );
  if (element.type === 'triangle')
    return shape(
      `<polygon points="${n(x + width / 2)},${n(y)} ${n(x + width)},${n(y + height)} ${n(x)},${n(y + height)}" fill="${fill}" ${stroke}/>`,
    );
  if (element.type === 'polygon' || element.type === 'star') {
    if ((element.rounded ?? 0) > 0)
      return shape(
        `<path d="${shapePathData(element, width, height)}" fill="${fill}" ${stroke}/>`,
        `data-mb="${element.type}"`,
      );
    const points = shapeVertices(element)
      .map(([px, py]) => `${n(x + px * width)},${n(y + py * height)}`)
      .join(' ');
    return shape(`<polygon points="${points}" fill="${fill}" ${stroke}/>`);
  }
  if (element.type === 'path') {
    const faceFills = element.generator?.kind === 'box3d' ? element.generator.faceFills : undefined;
    const faceContent = faceFills?.length
      ? pathSubpaths(element.commands)
          .map(
            (commands, index) =>
              `<path d="${pathDataCommands(commands, x, y, width, height)}" fill="${escapeXml(faceFills[index] ?? 'none')}" ${stroke}/>`,
          )
          .join('')
      : `<path d="${pathData(element, x, y, width, height)}" fill="${element.filled ? fill : 'none'}" fill-rule="${element.fillRule ?? 'nonzero'}" ${stroke}/>`;
    return shape(
      faceContent,
      `data-mb="path"${element.sourceText ? ` data-mb-source-text="${escapeXml(element.sourceText)}"` : ''}${element.generator ? ` data-mb-generator="${escapeXml(element.generator.kind)}"` : ''}`,
    );
  }
  if (element.type === 'text') {
    // Designs align columns with runs of spaces; SVG collapses them unless told to keep them.
    const preserveSpaces = 'xml:space="preserve" style="white-space:pre"';
    const textPath = element.textPathId
      ? document.elements.find((item) => item.id === element.textPathId && item.type === 'path')
      : undefined;
    if (textPath?.type === 'path') {
      return `<text ${preserveSpaces} opacity="${n(Math.max(0, Math.min(1, element.opacity ?? 1)))}" font-family="${escapeXml(element.fontFamily)}" font-size="${n(element.fontSize)}" font-weight="${n(element.fontWeight)}" letter-spacing="${n(element.letterSpacing ?? 0)}"${textDecoration(element)} fill="${escapeXml(element.color ?? 'black')}"><textPath href="#mb-text-path-${escapeXml(textPath.id)}" startOffset="${n(Math.max(0, Math.min(100, element.textPathOffset ?? 0)))}%">${runSpans(element, elementRuns(element))}</textPath></text>`;
    }
    if (drawText) return `<g ${transform}>${drawText(element, { x, y, width, height })}</g>`;
    const anchor =
      element.horizontalAlign === 'center' ? 'middle' : element.horizontalAlign === 'right' ? 'end' : 'start';
    const tx =
      element.horizontalAlign === 'center' ? x + width / 2 : element.horizontalAlign === 'right' ? x + width : x;
    // A line is as tall as its largest run, as the printer lays it out.
    const lines = runLines(element);
    const sizes = lines.map((line) =>
      Math.max(...(line.length ? line : [{ text: '' }]).map((run) => resolveRun(element, run).fontSize)),
    );
    const pitch = (size: number) => size * (element.lineHeight ?? 1.2);
    const below = sizes.slice(1).reduce((sum, size) => sum + pitch(size), 0);
    const startY =
      element.verticalAlign === 'bottom'
        ? y + height - below
        : element.verticalAlign === 'middle'
          ? y + height / 2 - below / 2
          : y + sizes[0];
    const tspans = lines
      .map(
        (line, index) =>
          `<tspan x="${n(tx)}" dy="${index ? n(pitch(sizes[index])) : '0'}">${runSpans(element, line)}</tspan>`,
      )
      .join('');
    return `<text ${transform} ${preserveSpaces} x="${n(tx)}" y="${n(startY)}" text-anchor="${anchor}" font-family="${escapeXml(element.fontFamily)}" font-size="${n(element.fontSize)}" font-weight="${n(element.fontWeight)}" letter-spacing="${n(element.letterSpacing ?? 0)}"${textDecoration(element)} fill="${escapeXml(element.color ?? 'black')}">${tspans}</text>`;
  }
  if (element.type === 'image' || element.type === 'svg') {
    const resource = resources.get(element.resourceId);
    if (!resource) return '';
    return `<image ${transform} x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" preserveAspectRatio="${element.type === 'image' && element.fit === 'stretch' ? 'none' : element.type === 'image' && element.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'}"${element.type === 'image' && element.invert ? ' style="filter:invert(1)"' : ''} href="data:${resource.mimeType};base64,${resource.data}" xlink:href="data:${resource.mimeType};base64,${resource.data}"/>`;
  }
  if (element.type === 'qr') {
    const matrix = encodeQr(element.value, element.errorCorrection);
    const quiet = Math.max(0, Math.round(element.quietZone ?? DEFAULT_QR_QUIET_ZONE));
    const side = matrix.size + quiet * 2;
    const module = Math.min(width, height) / side;
    const ox = x + (width - module * side) / 2 + quiet * module;
    const oy = y + (height - module * side) / 2 + quiet * module;
    const path = matrix.data
      .map((dark, index) =>
        dark
          ? `M${n(ox + (index % matrix.size) * module)} ${n(oy + Math.floor(index / matrix.size) * module)}h${n(module)}v${n(module)}h-${n(module)}z`
          : '',
      )
      .join('');
    const fit = element.fitToBox ? ' data-mb-fit-to-box="true"' : '';
    return `<g ${transform} data-mb="qr" data-mb-data="${escapeXml(element.value)}"${templateAttribute(source)} data-mb-error-correction="${element.errorCorrection}" data-mb-quiet-zone="${quiet}"${fit}><path d="${path}" fill="${escapeXml(element.color ?? 'black')}"/></g>`;
  }
  if (element.type === 'barcode') {
    const encoded = encodeBarcode(element.value, element.symbology);
    const textHeight = element.showText ? Math.min(height * 0.25, 4) : 0;
    const barHeight = height - textHeight;
    const unit = width / encoded.pattern.length;
    let path = '';
    let cursor = x;
    for (let index = 0; index < encoded.pattern.length; index += 1) {
      const barWidth = Number(encoded.pattern[index]) * unit;
      if (index % 2 === 0) path += `M${n(cursor)} ${n(y)}h${n(barWidth)}v${n(barHeight)}h-${n(barWidth)}z`;
      cursor += barWidth;
    }
    const label = element.showText
      ? `<text x="${n(x + width / 2)}" y="${n(y + height - 0.4)}" text-anchor="middle" font-family="sans-serif" font-size="${n(Math.max(1, textHeight * 0.7))}" fill="${escapeXml(element.color ?? 'black')}">${escapeXml(encoded.text)}</text>`
      : '';
    return `<g ${transform} data-mb="barcode" data-mb-data="${escapeXml(element.value)}"${templateAttribute(source)} data-mb-symbology="${element.symbology}" data-mb-human-readable="${element.showText}"><path d="${path}" fill="${escapeXml(element.color ?? 'black')}"/>${label}</g>`;
  }
  return '';
}

/** Each run as a span that names only what differs from its element. */
function runSpans(element: TextElement, runs: TextRun[]): string {
  return runs
    .map((run) => {
      if (Object.keys(run).length === 1) return escapeXml(run.text);
      const style = resolveRun(element, run);
      const attributes = [
        run.fontFamily !== undefined
          ? `font-family="${escapeXml(style.fontFamily)}" font-weight="${n(style.fontWeight)}"`
          : '',
        run.fontSize !== undefined ? `font-size="${n(style.fontSize)}"` : '',
        run.color !== undefined ? `fill="${escapeXml(style.color ?? 'black')}"` : '',
        run.fontStyle !== undefined ? `font-style="${style.fontStyle}"` : '',
        run.underline !== undefined ? `text-decoration="${style.underline ? 'underline' : 'none'}"` : '',
        run.letterSpacing !== undefined ? `letter-spacing="${n(style.letterSpacing)}"` : '',
      ].filter(Boolean);
      return `<tspan ${attributes.join(' ')}>${escapeXml(run.text)}</tspan>`;
    })
    .join('');
}
function textDecoration(element: { fontStyle?: string; underline?: boolean }): string {
  return `${element.fontStyle === 'italic' ? ' font-style="italic"' : ''}${element.underline ? ' text-decoration="underline"' : ''}`;
}
function n(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}
function registrationMarks(width: number, height: number): string {
  const size = Math.min(width, height) * 0.04;
  const stroke = Math.max(0.1, size / 12);
  return `<g data-mb="registration-marks" fill="none" stroke="black" stroke-width="${n(stroke)}"><path d="M0 ${n(size)}V0H${n(size)}M${n(width - size)} 0H${n(width)}V${n(size)}M0 ${n(height - size)}V${n(height)}H${n(size)}M${n(width - size)} ${n(height)}H${n(width)}V${n(height - size)}"/></g>`;
}
function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}
function templateAttribute(source: LabelElement | undefined): string {
  const value =
    source &&
    (source.type === 'text' ? source.text : source.type === 'barcode' || source.type === 'qr' ? source.value : '');
  return value?.includes('{{') ? ` data-mb-template="${escapeXml(value)}"` : '';
}
function dashArray(dash: 'solid' | 'dashed' | 'dotted' | undefined): string {
  return dash === 'dashed' ? '3 2' : dash === 'dotted' ? '0.6 1.4' : 'none';
}
function gradientId(element: LabelElement): string {
  return `mb-gradient-${element.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}
function patternId(element: LabelElement): string {
  return `mb-pattern-${element.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}
function textPathDefinition(document: LabelDocument, element: LabelElement): string {
  if (element.type !== 'text' || !element.textPathId) return '';
  const path = document.elements.find((item) => item.id === element.textPathId && item.type === 'path');
  if (!path || path.type !== 'path') return '';
  const bounds = elementRootBounds(document, path);
  return `<path id="mb-text-path-${escapeXml(path.id)}" d="${pathData(path, bounds.x, bounds.y, bounds.width, bounds.height)}" fill="none" transform="rotate(${n(path.transform.rotation)} ${n(bounds.x + bounds.width / 2)} ${n(bounds.y + bounds.height / 2)})"/>`;
}
function gradientDefinition(element: LabelElement): string {
  if (!('fillGradient' in element) || !element.fillGradient || element.fillGradient.stops.length < 2) return '';
  const gradient = element.fillGradient;
  const stops = gradient.stops
    .map(
      (stop) =>
        `<stop offset="${n(Math.max(0, Math.min(1, stop.offset)) * 100)}%" stop-color="${escapeXml(stop.color)}" stop-opacity="${n(Math.max(0, Math.min(1, stop.opacity ?? 1)))}"/>`,
    )
    .join('');
  return gradient.type === 'radial'
    ? `<radialGradient id="${gradientId(element)}" cx="50%" cy="50%" r="50%">${stops}</radialGradient>`
    : `<linearGradient id="${gradientId(element)}" x1="0%" y1="0%" x2="100%" y2="0%" gradientTransform="rotate(${n(gradient.angle)} .5 .5)">${stops}</linearGradient>`;
}
function patternDefinition(element: LabelElement): string {
  if (!('fillPattern' in element) || !element.fillPattern) return '';
  const pattern = element.fillPattern;
  const scale = Math.max(0.5, Math.min(20, pattern.scale));
  const foreground = escapeXml(pattern.foreground);
  const background = escapeXml(pattern.background);
  const content =
    pattern.type === 'dots'
      ? `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><circle cx="${n(scale / 2)}" cy="${n(scale / 2)}" r="${n(scale * 0.12)}" fill="${foreground}"/>`
      : pattern.type === 'diagonal'
        ? `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><path d="M-${n(scale * 0.25)} ${n(scale * 0.25)}L${n(scale * 0.25)} -${n(scale * 0.25)}M0 ${n(scale)}L${n(scale)} 0M${n(scale * 0.75)} ${n(scale * 1.25)}L${n(scale * 1.25)} ${n(scale * 0.75)}" stroke="${foreground}" stroke-width="${n(scale * 0.2)}"/>`
        : `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><path d="M0 0H${n(scale)}M0 0V${n(scale)}" stroke="${foreground}" stroke-width="${n(scale * 0.1)}"/>`;
  return `<pattern id="${patternId(element)}" patternUnits="userSpaceOnUse" width="${n(scale)}" height="${n(scale)}">${content}</pattern>`;
}
function fillPaint(element: LabelElement): string {
  if ('fillPattern' in element && element.fillPattern) return `url(#${patternId(element)})`;
  if (!('fillGradient' in element) || !element.fillGradient || element.fillGradient.stops.length < 2)
    return escapeXml('fillColor' in element ? (element.fillColor ?? 'black') : 'black');
  return `url(#${gradientId(element)})`;
}
function pathData(
  element: Extract<LabelElement, { type: 'path' }>,
  x: number,
  y: number,
  width: number,
  height: number,
): string {
  return pathDataCommands(element.commands, x, y, width, height);
}
function pathDataCommands(
  commands: import('../model/model.js').PathCommand[],
  x: number,
  y: number,
  width: number,
  height: number,
): string {
  return commands
    .map((command) => {
      const v = command.values;
      if (command.kind === 'Z') return 'Z';
      const values = v.map((value, index) => `${n((index % 2 ? y : x) + value * (index % 2 ? height : width))}`);
      return `${command.kind}${values.join(' ')}`;
    })
    .join(' ');
}
