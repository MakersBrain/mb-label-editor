// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Text as the canvas shows it: the selected record merged in, the same overflow and shrink-to-fit
 * rules the SDK prints with, measured on a 2D canvas, and embedded faces registered with the
 * document so the preview uses them. Each canvas keeps its own measurer and caches.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { evaluateTemplate } from '../../core/template/evaluate.js';
import { mergeText } from '../../core/template/materialize.js';
import { elementRuns, resolveRun, runLines } from '../../core/text/text-runs.js';
import type { FontResource, LabelElement, TextElement, TextRun } from '../../model/model.js';
import { fontStack } from '../../sources/fonts/fonts.js';

const pxPerMm = CANVAS_PX_PER_MM;
const verticalPlacement: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
/**
 * The body of styled text has no size of its own: with a line height in proportion, each line
 * is then as tall as its largest run, as the printer lays it out, and never the box's size. Nor
 * an underline: one on the body would run under every run, whatever the run says.
 */
export const RUNS_BODY = ';font-size:0;text-decoration:none';
/** Vertical placement lives on the box; the line itself is a block so an over-long line clips from its trailing edge, the way the printer truncates it. */
export const textBoxStyle = (element: Extract<LabelElement, { type: 'text' }>): string =>
  `display:flex;align-items:${verticalPlacement[element.verticalAlign] ?? 'center'};overflow:${clipsText(element) ? 'hidden' : 'visible'}`;
/** A line shrunk to its box fills it to the pixel, so clipping it could only shave its last letter. */
const clipsText = (element: TextElement): boolean =>
  element.overflow !== 'auto-height' && (element.overflow !== 'shrink-to-fit' || element.text.includes('\n'));
/** Each run's own settings as CSS, at the fitted scale. */
export function runStyle(element: TextElement, run: TextRun, fit: number): string {
  const style = resolveRun(element, run);
  return `font-family:${fontStack(style.fontFamily)};font-weight:${style.fontWeight};font-size:${style.fontSize * fit * pxPerMm}px;letter-spacing:${style.letterSpacing * fit * pxPerMm}px;font-style:${style.fontStyle};text-decoration:${style.underline ? 'underline' : 'none'}${style.color ? `;color:${style.color}` : ''}`;
}

/** `record` reads the selected record whose values the canvas shows. */
export function createTextFit(options: { record(): Record<string, string> | undefined }) {
  // Plain variable: it is created lazily from template expressions, where state writes are forbidden.
  let measurer: CanvasRenderingContext2D | null | undefined;
  /** Width in pixels of the widest line, at the element's own face and size. */
  /** Widest line of a text run, memoised by font and text; cleared when an embedded face registers because its metrics change. */
  const lineWidths = new Map<string, number>();
  const registeredFonts = new Set<string>();
  /** Text on the canvas shows the selected record's values; the raw expression stays editable in Properties. */
  function merged(source: string): string {
    const currentRecord = options.record();
    if (!currentRecord || !source.includes('{{')) return source;
    try {
      return evaluateTemplate(source, { record: currentRecord, locale: globalThis.navigator?.language });
    } catch {
      return source;
    }
  }
  function lineWidth(element: Extract<LabelElement, { type: 'text' }>, text: string, size: number): number {
    if (measurer === undefined)
      measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measurer || !text) return 0;
    const font = `${element.fontWeight} ${size * pxPerMm}px ${element.fontFamily}`;
    const key = `${font}\u0000${text}`;
    const cached = lineWidths.get(key);
    if (cached !== undefined) return cached;
    if (lineWidths.size > 2000) lineWidths.clear();
    measurer.font = font;
    const width = Math.max(...text.split('\n').map((line) => measurer!.measureText(line).width));
    lineWidths.set(key, width);
    return width;
  }
  /** The runs the canvas shows: the selected record's values merged in, each keeping its run's style. */
  function displayRuns(element: TextElement): TextRun[] {
    const currentRecord = options.record();
    if (!currentRecord || !element.text.includes('{{')) return elementRuns(element);
    try {
      const merged = mergeText(element, { record: currentRecord, locale: globalThis.navigator?.language });
      return elementRuns({ ...element, ...merged });
    } catch {
      return elementRuns(element);
    }
  }
  /** Widest line of styled runs in pixels, each run measured in its own face and size. */
  function runsWidth(element: TextElement, runs: TextRun[]): number {
    if (measurer === undefined)
      measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measurer) return 0;
    let widest = 0;
    for (const line of runLines(element, runs)) {
      let width = 0;
      for (const run of line) {
        const style = resolveRun(element, run);
        measurer.font = `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight} ${style.fontSize * pxPerMm}px ${style.fontFamily}`;
        width += measurer.measureText(run.text).width + style.letterSpacing * pxPerMm * [...run.text].length;
      }
      widest = Math.max(widest, width);
    }
    return widest;
  }
  /** Shrink-to-fit scales every run alike, as the SDK does: the factor for the largest run. */
  /** `generation` changes when an embedded face finishes loading, so the fit is measured again. */
  function runsFit(element: TextElement, runs: TextRun[], generation = 0): number {
    void generation;
    if (element.overflow !== 'shrink-to-fit') return 1;
    const widest = runsWidth(element, runs);
    const tallest = Math.max(...runs.map((run) => resolveRun(element, run).fontSize));
    return Math.min(1, widest ? (element.transform.width * pxPerMm) / widest : 1, element.transform.height / tallest);
  }
  /** Mirrors the SDK's shrink-to-fit: one linear scale down to whichever of the box's width or height binds first. */
  function fittedFontSize(element: Extract<LabelElement, { type: 'text' }>, text: string): number {
    const widest = lineWidth(element, text, element.fontSize);
    return (
      element.fontSize *
      Math.min(
        1,
        widest ? (element.transform.width * pxPerMm) / widest : 1,
        element.transform.height / element.fontSize,
      )
    );
  }
  /** The SDK owns the printed layout, so the canvas honours the same overflow rules instead of always wrapping and clipping. */
  function textStyle(element: Extract<LabelElement, { type: 'text' }>, _generation = 0): string {
    const text = merged(element.text);
    const wraps = element.overflow === 'word-wrap' || element.overflow === 'auto-height';
    const styled = element.runs?.length ? displayRuns(element) : undefined;
    const fit = styled ? runsFit(element, styled) : 1;
    const size = styled
      ? element.fontSize * fit
      : element.overflow === 'shrink-to-fit'
        ? fittedFontSize(element, text)
        : element.fontSize;
    const width = styled ? runsWidth(element, styled) * fit : lineWidth(element, text, size);
    // The printer truncates a long line from its tail, so an overflowing line is pinned to the start rather than centred.
    const align = !wraps && width > element.transform.width * pxPerMm ? 'left' : element.horizontalAlign;
    return `font-family:${fontStack(element.fontFamily)};font-weight:${element.fontWeight};font-size:${size * pxPerMm}px;letter-spacing:${(element.letterSpacing ?? 0) * pxPerMm}px;line-height:${element.lineHeight ?? 1.2};text-align:${align};white-space:${wraps ? 'pre-wrap' : 'pre'};overflow-wrap:${wraps ? 'anywhere' : 'normal'}${element.color ? `;color:${element.color}` : ''}${element.fontStyle === 'italic' ? ';font-style:italic' : ''}${element.underline ? ';text-decoration:underline' : ''}`;
  }
  /**
   * An embedded face is only a byte array until it is registered, so the canvas would otherwise preview
   * every label in the fallback font. `onregistered` runs each time a face has loaded.
   */
  async function registerFonts(fonts: FontResource[], onregistered: () => void) {
    if (typeof FontFace !== 'function' || typeof document === 'undefined') return;
    for (const font of fonts) {
      if (registeredFonts.has(font.id)) continue;
      registeredFonts.add(font.id);
      try {
        const face = new FontFace(font.family, `url(data:${font.mimeType};base64,${font.data})`, {
          weight: String(font.weight),
          style: font.style,
        });
        document.fonts.add(await face.load());
        onregistered();
        lineWidths.clear();
      } catch {
        registeredFonts.delete(font.id);
      }
    }
  }
  return { merged, displayRuns, runsFit, textStyle, registerFonts };
}
