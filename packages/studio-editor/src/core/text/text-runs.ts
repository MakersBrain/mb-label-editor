// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Styled text runs, as InDesign, Illustrator and Figma model them: character settings (face,
 * size, colour, italic, underline, letter spacing) belong to text ranges, paragraph settings
 * (alignment, line height, overflow) to the box. A run sets only what differs from its element;
 * the rest falls back to the element. The runs' texts always join to exactly `element.text`.
 *
 * The face is one setting made of three fields: a run that sets `fontFamily` also owns
 * `fontWeight` and `fontResourceId` (absent means the family is not embedded).
 */
import type { TextElement, TextRun } from '../../model/model.js';

/** The character settings a run can carry. */
export type CharacterStyle = Omit<TextRun, 'text'>;
export type CharacterField = keyof CharacterStyle;
/** Settings other than the face, which is handled as one unit. */
const PLAIN_FIELDS = ['fontSize', 'color', 'fontStyle', 'underline', 'letterSpacing'] as const;
export const CHARACTER_FIELDS: readonly CharacterField[] = [
  'fontFamily',
  'fontWeight',
  'fontResourceId',
  ...PLAIN_FIELDS,
];

/** A run's settings with every fallback applied. */
export interface ResolvedStyle {
  fontFamily: string;
  fontWeight: number;
  fontResourceId?: string;
  fontSize: number;
  color?: string;
  fontStyle: 'normal' | 'italic';
  underline: boolean;
  letterSpacing: number;
}

/**
 * Character settings, or a function that works them out from each run's own resolved style, for
 * changes such as Bold that must leave the rest of a mixed selection as it was.
 */
export type CharacterChange = CharacterStyle | ((resolved: ResolvedStyle) => CharacterStyle);

/**
 * Bold or italic switched on or off, run by run: each run keeps its own family and its other
 * attribute, and takes the embedded face for the new pair when the label has one; else the face of
 * that weight in the other style (slanted when printed), else the face it had.
 */
export function faceToggle(
  kind: 'bold' | 'italic',
  on: boolean,
  fonts: readonly { id: string; family: string; weight: number; style?: string }[],
): (resolved: ResolvedStyle) => CharacterStyle {
  return (resolved) => {
    const weight = kind === 'bold' ? (on ? 700 : 400) : resolved.fontWeight;
    const style = kind === 'italic' ? (on ? 'italic' : 'normal') : resolved.fontStyle;
    const family = resolved.fontFamily.toLowerCase();
    const faces = fonts.filter((item) => item.family.toLowerCase() === family && item.weight === weight);
    // The exact face, else the weight in the other style: printers slant a face, never embolden.
    const font = faces.find((item) => (item.style ?? 'normal') === style) ?? faces[0];
    return {
      fontFamily: resolved.fontFamily,
      fontWeight: weight,
      fontResourceId: font?.id ?? resolved.fontResourceId,
      ...(kind === 'italic' ? { fontStyle: style } : {}),
    };
  };
}

export function resolveRun(element: TextElement, run: CharacterStyle): ResolvedStyle {
  const face =
    run.fontFamily !== undefined
      ? { fontFamily: run.fontFamily, fontWeight: run.fontWeight ?? 400, fontResourceId: run.fontResourceId }
      : {
          fontFamily: element.fontFamily,
          fontWeight: element.fontWeight,
          fontResourceId: element.fontResourceId,
        };
  return {
    ...face,
    fontSize: run.fontSize ?? element.fontSize,
    color: run.color ?? element.color,
    fontStyle: run.fontStyle ?? element.fontStyle ?? 'normal',
    underline: run.underline ?? element.underline ?? false,
    letterSpacing: run.letterSpacing ?? element.letterSpacing ?? 0,
  };
}

/** The element's text as runs: its own runs, or one run that sets nothing. */
export function elementRuns(element: TextElement): TextRun[] {
  // Runs left behind by a text change that did not carry them are ignored, never misapplied.
  return element.runs?.length && element.runs.map((run) => run.text).join('') === element.text
    ? element.runs
    : [{ text: element.text }];
}

const sameFace = (run: CharacterStyle, element: TextElement) =>
  run.fontFamily === element.fontFamily &&
  (run.fontWeight ?? 400) === element.fontWeight &&
  run.fontResourceId === element.fontResourceId;
const sameValue = (field: (typeof PLAIN_FIELDS)[number], value: unknown, element: TextElement) => {
  const own = element[field];
  if (field === 'fontStyle') return (value ?? 'normal') === (own ?? 'normal');
  if (field === 'underline') return (value ?? false) === (own ?? false);
  if (field === 'letterSpacing') return (value ?? 0) === (own ?? 0);
  return value === own;
};

/** Only what the run sets differently from the element. */
function ownStyle(run: CharacterStyle, element: TextElement): CharacterStyle {
  const style: CharacterStyle = {};
  if (run.fontFamily !== undefined && !sameFace(run, element)) {
    style.fontFamily = run.fontFamily;
    style.fontWeight = run.fontWeight ?? 400;
    if (run.fontResourceId !== undefined) style.fontResourceId = run.fontResourceId;
  }
  for (const field of PLAIN_FIELDS) {
    const value = run[field];
    if (value !== undefined && !sameValue(field, value, element)) (style as Record<string, unknown>)[field] = value;
  }
  return style;
}
const styleKey = (style: CharacterStyle) => JSON.stringify(CHARACTER_FIELDS.map((field) => style[field] ?? null));

/**
 * The canonical form: runs that join to `text`, none empty, each setting only what differs from
 * the element, neighbours of one style merged, and no runs at all when none sets anything.
 * Runs that no longer join to the text (another program edited it) are dropped.
 */
export function normalizeRuns(element: TextElement): TextRun[] | undefined {
  const runs = element.runs;
  if (!runs?.length) return undefined;
  if (runs.map((run) => run.text).join('') !== element.text) return undefined;
  const merged: TextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const style = ownStyle(run, element);
    const last = merged.at(-1);
    if (last && styleKey(last) === styleKey(style)) last.text += run.text;
    else merged.push({ text: run.text, ...style });
  }
  return merged.some((run) => Object.keys(run).length > 1) ? merged : undefined;
}

/** The element with its runs in canonical form; the same object when nothing changes. */
export function withNormalRuns<T extends TextElement>(element: T): T {
  const runs = normalizeRuns(element);
  if (JSON.stringify(runs) === JSON.stringify(element.runs)) return element;
  const { runs: _old, ...rest } = element;
  return (runs ? { ...rest, runs } : rest) as T;
}

/** Cuts runs so a boundary falls at each offset (UTF-16 code units, like JavaScript strings). */
function splitAt(runs: TextRun[], offsets: number[]): TextRun[] {
  const result: TextRun[] = [];
  let start = 0;
  for (const run of runs) {
    const end = start + run.text.length;
    let from = start;
    for (const at of offsets.filter((offset) => offset > start && offset < end).sort((a, b) => a - b)) {
      result.push({ ...run, text: run.text.slice(from - start, at - start) });
      from = at;
    }
    result.push({ ...run, text: run.text.slice(from - start) });
    start = end;
  }
  return result;
}

/** Writes a style onto a run. Setting the face sets all three face fields. */
function applyStyle(run: TextRun, style: CharacterStyle): TextRun {
  const next: TextRun = { ...run };
  if ('fontFamily' in style || 'fontWeight' in style || 'fontResourceId' in style) {
    next.fontFamily = style.fontFamily ?? run.fontFamily;
    next.fontWeight = style.fontWeight ?? run.fontWeight;
    if (style.fontResourceId !== undefined) next.fontResourceId = style.fontResourceId;
    else delete next.fontResourceId;
  }
  for (const field of PLAIN_FIELDS)
    if (field in style) {
      const value = style[field];
      if (value === undefined) delete next[field];
      else (next as unknown as Record<string, unknown>)[field] = value;
    }
  return next;
}

/**
 * Applies character settings to `text[start, end)`, as a text editor does to its selection.
 * Returns the element's new `runs` (undefined when the whole text ends up in the box style).
 */
export function styleRange(
  element: TextElement,
  start: number,
  end: number,
  change: CharacterChange,
): TextRun[] | undefined {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(element.text.length, Math.max(start, end));
  if (from >= to) return element.runs;
  // A face change needs the run to name the face, even where the element already has it.
  const resolvedFace = (run: TextRun) => {
    const resolved = resolveRun(element, run);
    return {
      fontFamily: resolved.fontFamily,
      fontWeight: resolved.fontWeight,
      fontResourceId: resolved.fontResourceId,
    };
  };
  let offset = 0;
  const runs = splitAt(elementRuns(element), [from, to]).map((run) => {
    const at = offset;
    offset += run.text.length;
    if (at < from || at >= to) return run;
    const style = typeof change === 'function' ? change(resolveRun(element, run)) : change;
    const faceStyle = 'fontWeight' in style && !('fontFamily' in style) ? { ...resolvedFace(run), ...style } : style;
    return applyStyle(run, faceStyle);
  });
  return normalizeRuns({ ...element, runs });
}

/**
 * The box itself takes the settings and every run forgets them, as applying a style to a whole
 * selected text frame does. Returns the patch for the element.
 */
export function boxStylePatch(element: TextElement, style: CharacterStyle): Partial<TextElement> {
  const next = { ...element, ...style } as TextElement;
  const face = 'fontFamily' in style || 'fontWeight' in style || 'fontResourceId' in style;
  const runs = element.runs?.map((run) => {
    const copy = { ...run };
    if (face) {
      delete copy.fontFamily;
      delete copy.fontWeight;
      delete copy.fontResourceId;
    }
    for (const field of PLAIN_FIELDS) if (field in style) delete copy[field];
    return copy;
  });
  return { ...style, runs: normalizeRuns({ ...next, runs }) };
}

/** Marks a setting that differs across a range. */
export const MIXED = Symbol('mixed');
export type RangeStyle = { [K in keyof ResolvedStyle]: ResolvedStyle[K] | typeof MIXED };

/**
 * The settings of `text[start, end)` for the Inspector: each value, or `MIXED` where the range
 * holds more than one. An empty range reports the character before it, as a caret does.
 */
export function rangeStyle(element: TextElement, start = 0, end = element.text.length): RangeStyle {
  let from = Math.max(0, Math.min(start, end));
  let to = Math.min(element.text.length, Math.max(start, end));
  if (from === to) {
    from = Math.max(0, from - 1);
    to = Math.min(element.text.length, from + 1);
  }
  const styles: ResolvedStyle[] = [];
  let offset = 0;
  for (const run of elementRuns(element)) {
    const at = offset;
    offset += run.text.length;
    if (offset > from && at < to) styles.push(resolveRun(element, run));
  }
  if (!styles.length) styles.push(resolveRun(element, {}));
  const result = { ...styles[0] } as RangeStyle;
  for (const key of Object.keys(result) as (keyof ResolvedStyle)[])
    if (styles.some((style) => style[key] !== styles[0][key])) (result as Record<string, unknown>)[key] = MIXED;
  return result;
}

/** Whether any run sets this setting differently from the box. */
export function hasMixedField(element: TextElement, field: keyof ResolvedStyle): boolean {
  return rangeStyle(element)[field] === MIXED;
}

/**
 * Replaces `text[start, end)` with `insert`. Inserted text takes the style of the character
 * before it (the first character's at the very start), as typing does.
 */
export function replaceRange(
  element: TextElement,
  start: number,
  end: number,
  insert: string,
): { text: string; runs: TextRun[] | undefined } {
  const text = element.text.slice(0, start) + insert + element.text.slice(end);
  if (!element.runs?.length) return { text, runs: undefined };
  const pieces = splitAt(element.runs, [start, end]);
  const kept: TextRun[] = [];
  let offset = 0;
  let inserted = false;
  for (const run of pieces) {
    const at = offset;
    offset += run.text.length;
    if (at >= start && at < end) continue;
    if (!inserted && at >= start && insert) {
      const previous = kept.at(-1);
      if (previous) previous.text += insert;
      else kept.push({ ...run, text: insert });
      inserted = true;
    }
    kept.push({ ...run });
  }
  if (!inserted && insert) {
    const previous = kept.at(-1);
    if (previous) previous.text += insert;
    else kept.push({ text: insert });
  }
  return { text, runs: normalizeRuns({ ...element, text, runs: kept }) };
}

/**
 * Replaces the whole text with `next`, keeping styles on what did not change. The change is
 * found from the end first, so text typed before a styled word stays out of that word; `caret`
 * (where the typing ended) settles the cases a plain comparison cannot.
 */
export function withText(
  element: TextElement,
  next: string,
  caret?: number,
): { text: string; runs: TextRun[] | undefined } {
  const previous = element.text;
  const suffixLimit = Math.min(previous.length, caret === undefined ? next.length : next.length - caret);
  let suffix = 0;
  while (suffix < suffixLimit && previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix += 1;
  const prefixLimit = Math.min(previous.length - suffix, next.length - suffix);
  let prefix = 0;
  while (prefix < prefixLimit && previous[prefix] === next[prefix]) prefix += 1;
  return replaceRange(element, prefix, previous.length - suffix, next.slice(prefix, next.length - suffix));
}

/**
 * The characters `text[start, end)` with every setting spelled out, as copied: pasted into any
 * box they keep the look they had, whatever that box's own settings.
 */
export function sliceRuns(element: TextElement, start: number, end: number): TextRun[] {
  const result: TextRun[] = [];
  let offset = 0;
  for (const run of elementRuns(element)) {
    const from = Math.max(start, offset);
    const to = Math.min(end, offset + run.text.length);
    if (to > from) {
      const { color, fontResourceId, ...style } = resolveRun(element, run);
      result.push({
        text: run.text.slice(from - offset, to - offset),
        ...style,
        ...(color !== undefined ? { color } : {}),
        ...(fontResourceId !== undefined ? { fontResourceId } : {}),
      });
    }
    offset += run.text.length;
  }
  return result;
}

/** Replaces `text[start, end)` with styled runs, as a paste of copied characters does. */
export function insertRuns(
  element: TextElement,
  start: number,
  end: number,
  inserted: readonly TextRun[],
): { text: string; runs: TextRun[] | undefined } {
  const pasted = inserted.filter((run) => run.text);
  const text = element.text.slice(0, start) + pasted.map((run) => run.text).join('') + element.text.slice(end);
  let offset = 0;
  const before: TextRun[] = [];
  const after: TextRun[] = [];
  for (const run of splitAt(elementRuns(element), [start, end])) {
    if (offset + run.text.length <= start) before.push(run);
    else if (offset >= end) after.push(run);
    offset += run.text.length;
  }
  const runs = [...before, ...pasted.map((run) => ({ ...run })), ...after];
  return { text, runs: normalizeRuns({ ...element, text, runs }) };
}

/** The runs cut into lines at each `\n`; an empty line keeps the style it was typed in. */
export function runLines(element: TextElement, runs = elementRuns(element)): TextRun[][] {
  const lines: TextRun[][] = [[]];
  for (const run of runs)
    run.text.split('\n').forEach((part, index) => {
      if (index) lines.push([]);
      if (part) lines.at(-1)!.push({ ...run, text: part });
    });
  return lines;
}

/**
 * Runs for text that changed by data merge: text outside an expression keeps its run, and an
 * expression's value takes the style of the run that holds its `{{`. Mirrors the printer SDK.
 */
export function mergeRuns(
  runs: TextRun[],
  expressions: { start: number; end: number; value: string }[],
  source: string,
): TextRun[] {
  const merged: TextRun[] = [];
  let start = 0;
  const all = [...expressions, { start: source.length, end: source.length, value: '' }];
  for (const run of runs) {
    const end = start + run.text.length;
    let value = '';
    let literal = start;
    for (const expression of all) {
      const from = Math.max(literal, start);
      const to = Math.min(expression.start, end);
      if (from < to) value += source.slice(from, to);
      if (expression.start >= start && expression.start < end) value += expression.value;
      literal = expression.end;
    }
    if (value) merged.push({ ...run, text: value });
    start = end;
  }
  return merged;
}
