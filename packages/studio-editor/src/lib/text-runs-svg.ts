// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Styled text for printers that only read document v4: the runs are laid out the way the v5 SDK
 * lays them out (lines wrap across runs, runs share a baseline, a line is as tall as its largest
 * run) and drawn as glyph outlines in an SVG, which every SDK prints. The SVG renderer has no
 * fonts, so text has to arrive as paths.
 */
import type { Font } from 'opentype.js';
import { parseFont } from '../core/text/opentype.js';
import type { LabelElement, Resource } from '../model/model.js';
import { svgResource } from './thermal-svg.js';

interface SdkRun {
  text: string;
  fontResource?: string | null;
  fontSize?: number;
  color?: string;
  fontStyle?: string;
  underline?: boolean;
  letterSpacing?: number;
}
interface Style {
  font: Font;
  /** Millimetres. */
  size: number;
  color: string;
  slant: boolean;
  underline: boolean;
  spacing: number;
}
interface Piece {
  style: number;
  text: string;
}
/** Synthetic italic shears by 12 degrees, as the SDK and browsers do. */
const SLANT = 0.213;
const mm = (micrometres: number) => micrometres / 1000;

/**
 * An SVG drawing of a v5 text element with runs, or undefined when a run has no embedded face
 * (the built-in printer face has no outlines to draw).
 */
export function runsDrawing(
  element: Record<string, unknown>,
  resources: { id: string; dataBase64: string }[],
): Resource | undefined {
  const runs = element.runs as SdkRun[] | undefined;
  if (!runs?.length) return undefined;
  const faces = new Map<string, Font | undefined>();
  const face = (id: unknown): Font | undefined => {
    if (typeof id !== 'string') return undefined;
    if (!faces.has(id)) {
      const resource = resources.find((item) => item.id === id);
      try {
        faces.set(id, resource ? parseFont(bytes(resource.dataBase64).buffer as ArrayBuffer) : undefined);
      } catch {
        faces.set(id, undefined);
      }
    }
    return faces.get(id);
  };
  const styles: Style[] = [];
  for (const run of runs) {
    // null names the built-in face, which has no outlines to draw.
    const font = face(run.fontResource === undefined ? element.fontResource : run.fontResource);
    if (!font) return undefined;
    const italic = (run.fontStyle ?? element.fontStyle) === 'italic';
    styles.push({
      font,
      size: mm(Number(run.fontSize ?? element.fontSize)),
      // Document v4 prints in black, as plain text does once its colour is dropped.
      color: '#000000',
      slant: italic && !((font.tables.head?.macStyle ?? 0) & 2),
      underline: (run.underline ?? element.underline) === true,
      spacing: mm(Number(run.letterSpacing ?? element.letterSpacing ?? 0)),
    });
  }
  const transform = element.transform as { width: number; height: number };
  const width = mm(transform.width);
  const height = mm(transform.height);
  const overflow = String(element.overflow);
  const permille = typeof element.lineHeightPermille === 'number' ? element.lineHeightPermille : undefined;
  let sized = styles;
  if (overflow === 'shrink-to-fit') {
    const largest = Math.max(...styles.map((style) => style.size));
    for (let factor = 1; factor > 0.01; factor -= 0.01) {
      sized = styles.map((style) => ({ ...style, size: style.size * factor }));
      const lines = layOut(runs, sized, width, false, permille);
      if (
        (lines.every((line) => line.width <= width) && lines.reduce((sum, line) => sum + line.pitch, 0) <= height) ||
        largest * factor < 0.1
      )
        break;
    }
  }
  let lines = layOut(runs, sized, width, overflow === 'word-wrap' || overflow === 'auto-height', permille);
  if (overflow !== 'auto-height') {
    let top = 0;
    let keep = 0;
    for (const line of lines) {
      if (keep > 0 && top + line.baseline > height) break;
      top += line.pitch;
      keep += 1;
    }
    lines = lines.slice(0, keep);
  }
  const total = lines.reduce((sum, line) => sum + line.pitch, 0);
  let top =
    element.verticalAlign === 'middle' ? (height - total) / 2 : element.verticalAlign === 'bottom' ? height - total : 0;
  let content = '';
  for (const line of lines) {
    const baseline = top + line.baseline;
    let pen =
      element.horizontalAlign === 'center'
        ? (width - line.width) / 2
        : element.horizontalAlign === 'right'
          ? width - line.width
          : 0;
    for (const piece of line.pieces) {
      const style = sized[piece.style];
      const advance = measure(style, piece.text);
      let path = '';
      let x = pen;
      const glyphs = glyphsOf(style.font, piece.text);
      glyphs.forEach((glyph, index) => {
        path += glyph.getPath(x, baseline, style.size).toPathData(3);
        const kerning = index + 1 < glyphs.length ? style.font.getKerningValue(glyph, glyphs[index + 1]) : 0;
        x += ((glyph.advanceWidth ?? 0) + kerning) * (style.size / style.font.unitsPerEm) + style.spacing;
      });
      const shear = style.slant ? ` transform="matrix(1 0 ${-SLANT} 1 ${n(SLANT * baseline)} 0)"` : '';
      if (path) content += `<path d="${path}" fill="${escapeXml(style.color)}"${shear}/>`;
      if (style.underline) {
        const post = style.font.tables.post as { underlinePosition?: number; underlineThickness?: number } | undefined;
        const scale = style.size / style.font.unitsPerEm;
        const position = (post?.underlinePosition ?? -style.font.unitsPerEm / 10) * scale;
        const thickness = Math.max(0.05, (post?.underlineThickness ?? style.font.unitsPerEm / 20) * scale);
        content += `<rect x="${n(pen)}" y="${n(baseline - position)}" width="${n(advance)}" height="${n(thickness)}" fill="${escapeXml(style.color)}"/>`;
      }
      pen += advance;
    }
    top += line.pitch;
  }
  const clip = overflow === 'auto-height' ? '' : ` overflow="hidden"`;
  // v4 has no opacity field, so the drawing carries the element's.
  const opacity = typeof element.opacityPermille === 'number' ? ` opacity="${n(element.opacityPermille / 1000)}"` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(width)} ${n(height)}" width="${n(width)}mm" height="${n(height)}mm"${clip}><g${opacity}>${content}</g></svg>`;
  return svgResource({ id: String(element.id), name: 'text' } as LabelElement, svg);
}

/** One glyph per character, as the outline export draws them; no substitutions are applied. */
const glyphsOf = (font: Font, text: string) => Array.from(text, (character) => font.charToGlyph(character));
function measure(style: Style, text: string): number {
  const glyphs = glyphsOf(style.font, text);
  let units = 0;
  glyphs.forEach((glyph, index) => {
    units += glyph.advanceWidth ?? 0;
    if (index + 1 < glyphs.length) units += style.font.getKerningValue(glyph, glyphs[index + 1]);
  });
  return (units * style.size) / style.font.unitsPerEm + style.spacing * glyphs.length;
}

interface Line {
  pieces: Piece[];
  width: number;
  pitch: number;
  baseline: number;
}
function append(row: Piece[], pieces: Piece[]) {
  for (const piece of pieces) {
    const last = row.at(-1);
    if (last && last.style === piece.style) last.text += piece.text;
    else row.push({ ...piece });
  }
}
/** The same line breaking as the SDK: spaces kept, dropped where a line wraps, long words broken. */
function layOut(runs: SdkRun[], styles: Style[], width: number, wrap: boolean, permille?: number): Line[] {
  const rowWidth = (row: Piece[]) => row.reduce((sum, piece) => sum + measure(styles[piece.style], piece.text), 0);
  const paragraphs: { pieces: Piece[]; empty: number }[] = [{ pieces: [], empty: 0 }];
  runs.forEach((run, style) =>
    run.text.split('\n').forEach((part, index) => {
      if (index) paragraphs.push({ pieces: [], empty: style });
      const current = paragraphs.at(-1)!;
      if (!current.pieces.length) current.empty = style;
      if (part) current.pieces.push({ style, text: part });
    }),
  );
  const lines: Line[] = [];
  for (const paragraph of paragraphs) {
    const rows: Piece[][] = [];
    if (!wrap) {
      const row: Piece[] = [];
      append(row, paragraph.pieces);
      rows.push(row);
    } else {
      const tokens: { space: boolean; pieces: Piece[] }[] = [];
      for (const piece of paragraph.pieces)
        for (const character of piece.text) {
          const space = /\s/.test(character);
          if (tokens.at(-1)?.space !== space) tokens.push({ space, pieces: [] });
          append(tokens.at(-1)!.pieces, [{ style: piece.style, text: character }]);
        }
      let row: Piece[] = [];
      let gap: Piece[] = [];
      let first = true;
      const breakWord = (word: Piece[]) => {
        const whole = row.map((piece) => ({ ...piece }));
        append(whole, word);
        if (rowWidth(whole) <= width) {
          row = whole;
          return;
        }
        for (const piece of word)
          for (const character of piece.text) {
            const candidate = row.map((item) => ({ ...item }));
            append(candidate, [{ style: piece.style, text: character }]);
            if (row.length && rowWidth(candidate) > width) {
              rows.push(row);
              row = [{ style: piece.style, text: character }];
            } else row = candidate;
          }
      };
      for (const token of tokens) {
        if (token.space) {
          gap = token.pieces;
          continue;
        }
        const spaces = gap;
        gap = [];
        if (first) {
          first = false;
          append(row, spaces);
          breakWord(token.pieces);
          continue;
        }
        const candidate = row.map((piece) => ({ ...piece }));
        append(candidate, spaces);
        append(candidate, token.pieces);
        if (row.length && rowWidth(candidate) <= width) {
          row = candidate;
          continue;
        }
        if (row.length) rows.push(row);
        row = [];
        breakWord(token.pieces);
      }
      rows.push(row);
    }
    for (const row of rows) {
      const used = row.length ? row.map((piece) => piece.style) : [paragraph.empty];
      const size = Math.max(...used.map((index) => styles[index].size));
      const ascent = Math.max(
        ...used.map((index) => (styles[index].font.ascender / styles[index].font.unitsPerEm) * styles[index].size),
      );
      const descent = Math.max(
        ...used.map((index) => (-styles[index].font.descender / styles[index].font.unitsPerEm) * styles[index].size),
      );
      const pitch = permille === undefined ? size : (size * permille) / 1000;
      const baseline = permille === undefined ? size : (pitch - ascent - descent) / 2 + ascent;
      lines.push({ pieces: row, width: rowWidth(row), pitch, baseline });
    }
  }
  return lines;
}

function bytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/^data:[^,]*,/, ''));
  const result = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) result[index] = binary.charCodeAt(index);
  return result;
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
