// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  uuid,
  type Bounds,
  type Constraint,
  type ContinuousMediaSettingsV1,
  type DitherSettings,
  type FillGradient,
  type FillPattern,
  type FontResource,
  type LabelDocument,
  type PathElement,
  type ShapeElement,
  type TextElement,
  type TextRun,
  type Resource,
  type ResourceOrigin,
} from '../model/model.js';
import { allFieldNames, resolvedRecords } from '../core/template/derived.js';
import { printsAsSvg } from './thermal-svg.js';

type EditableFallback = ShapeElement | PathElement;

export interface EditorMetadata {
  id: string;
  createdAt: string;
  modifiedAt: string;
  template?: LabelDocument['template'];
  continuousSettings?: ContinuousMediaSettingsV1;
  mediaLayout?: {
    bleedMm?: number;
    safeArea?: Bounds;
    showCutLine?: boolean;
    registrationMarks?: boolean;
    paperColor?: string;
  };
  fonts: LabelDocument['fonts'];
  resourceNames: Record<string, string>;
  /**
   * Asset key and source of inserted resources, by resource id. Optional and additive: written only when a
   * resource records an origin, ignored by older readers, and absent from documents saved before asset sources.
   */
  resourceOrigins?: Record<string, ResourceOrigin>;
  elements: Record<
    string,
    {
      name: string;
      visible?: boolean;
      locked?: boolean;
      fontFamily?: string;
      fontWeight?: number;
      letterSpacing?: number;
      lineHeight?: number;
      textPathId?: string;
      textPathOffset?: number;
      /** Exact editor runs (family, weight, any CSS colour, unrounded millimetres). */
      runs?: TextRun[];
      fit?: string;
      fitToBox?: boolean;
      dither?: DitherSettings;
      invert?: boolean;
      fillGradient?: FillGradient;
      fillPattern?: FillPattern;
      /** Paint of rectangles, ellipses, triangles and lines: the SDK only carries their stroke width and fill flag. */
      paint?: ShapePaint;
      opacity?: number;
      constraints?: Constraint[];
      fallback?: EditableFallback;
    }
  >;
}
export type ShapePaint = Pick<
  ShapeElement,
  'fillColor' | 'strokeColor' | 'strokeDash' | 'strokeCap' | 'strokeJoin' | 'cornerRadius'
>;
const paintedTypes = new Set(['rectangle', 'ellipse', 'triangle', 'line']);
function shapePaint(element: LabelDocument['elements'][number]): ShapePaint | undefined {
  if (!paintedTypes.has(element.type)) return undefined;
  const shape = element as ShapeElement;
  const paint: ShapePaint = {
    ...(shape.fillColor !== undefined ? { fillColor: shape.fillColor } : {}),
    ...(shape.strokeColor !== undefined ? { strokeColor: shape.strokeColor } : {}),
    ...(shape.strokeDash !== undefined ? { strokeDash: shape.strokeDash } : {}),
    ...(shape.strokeCap !== undefined ? { strokeCap: shape.strokeCap } : {}),
    ...(shape.strokeJoin !== undefined ? { strokeJoin: shape.strokeJoin } : {}),
    ...(shape.cornerRadius !== undefined ? { cornerRadius: shape.cornerRadius } : {}),
  };
  return Object.keys(paint).length ? paint : undefined;
}
const colour = (value: unknown) => (typeof value === 'string' && value.length <= 64 ? value : undefined);
function paintSetting(value: unknown): ShapePaint | undefined {
  if (!isRecord(value)) return undefined;
  const pick = <T extends string>(item: unknown, allowed: readonly T[]) =>
    allowed.includes(item as T) ? (item as T) : undefined;
  const paint: ShapePaint = {
    fillColor: colour(value.fillColor),
    strokeColor: colour(value.strokeColor),
    strokeDash: pick(value.strokeDash, ['solid', 'dashed', 'dotted'] as const),
    strokeCap: pick(value.strokeCap, ['butt', 'round', 'square'] as const),
    strokeJoin: pick(value.strokeJoin, ['miter', 'round', 'bevel'] as const),
    cornerRadius:
      Number.isFinite(value.cornerRadius) && Number(value.cornerRadius) >= 0 ? Number(value.cornerRadius) : undefined,
  };
  for (const key of Object.keys(paint) as (keyof ShapePaint)[]) if (paint[key] === undefined) delete paint[key];
  return Object.keys(paint).length ? paint : undefined;
}
/**
 * The SDK materialises records itself, so it receives derived columns as plain
 * values; the definitions ride along so the editor can restore them on read.
 */
function flattenTemplate(template: LabelDocument['template']): LabelDocument['template'] {
  if (!template?.derived?.length) return template;
  return { ...template, fields: allFieldNames(template), records: resolvedRecords(template, { lenient: true }) };
}
export function restoreTemplate<T extends NonNullable<LabelDocument['template']>>(template: T): T {
  const derived = template.derived ?? [];
  if (!derived.length) return template;
  const names = new Set(derived.map((item) => item.name));
  return {
    ...template,
    fields: template.fields.filter((field) => !names.has(field)),
    records: template.records.map((record) =>
      Object.fromEntries(Object.entries(record).filter(([key]) => !names.has(key))),
    ),
  };
}
export function encodeEditorMetadata(document: LabelDocument, allResources: Resource[]): EditorMetadata {
  return {
    id: document.id,
    createdAt: document.createdAt,
    modifiedAt: document.modifiedAt,
    template: flattenTemplate(document.template),
    continuousSettings: document.media.continuousSettings,
    mediaLayout: {
      ...(Number.isFinite(document.media.bleedMm) ? { bleedMm: Math.max(0, document.media.bleedMm!) } : {}),
      ...(document.media.safeArea ? { safeArea: structuredClone(document.media.safeArea) } : {}),
      ...(document.media.showCutLine !== undefined ? { showCutLine: document.media.showCutLine } : {}),
      ...(document.media.registrationMarks !== undefined
        ? { registrationMarks: document.media.registrationMarks }
        : {}),
      ...(document.media.paperColor ? { paperColor: document.media.paperColor } : {}),
    },
    fonts: document.fonts.map((font) => {
      const origin = portableOrigin(font.origin);
      return origin === font.origin ? font : { ...font, origin };
    }),
    resourceNames: Object.fromEntries(allResources.map((resource) => [resource.id, resource.name])),
    ...originsOf(allResources),
    elements: Object.fromEntries(
      document.elements.map((element) => [
        element.id,
        {
          name: element.name,
          visible: element.visible,
          locked: element.locked,
          ...(element.type === 'text'
            ? {
                fontFamily: element.fontFamily,
                fontWeight: element.fontWeight,
                letterSpacing: element.letterSpacing,
                lineHeight: element.lineHeight,
                textPathId: element.textPathId,
                textPathOffset: element.textPathOffset,
                ...(element.runs?.length ? { runs: structuredClone(element.runs) } : {}),
              }
            : {}),
          ...(element.type === 'image' ? { fit: element.fit, dither: element.dither, invert: element.invert } : {}),
          ...(element.type === 'qr' && element.fitToBox ? { fitToBox: true } : {}),
          ...('fillGradient' in element && element.fillGradient
            ? { fillGradient: structuredClone(element.fillGradient) }
            : {}),
          ...('fillPattern' in element && element.fillPattern
            ? { fillPattern: structuredClone(element.fillPattern) }
            : {}),
          ...(shapePaint(element) ? { paint: shapePaint(element) } : {}),
          ...(element.opacity !== undefined ? { opacity: element.opacity } : {}),
          ...(printsAsSvg(element) ? { fallback: structuredClone(element) as unknown as EditableFallback } : {}),
          constraints: element.constraints,
        },
      ]),
    ),
  };
}
export function completeEditorMetadata(metadata: Partial<EditorMetadata>): EditorMetadata {
  return {
    id: metadata.id ?? uuid(),
    createdAt: metadata.createdAt ?? new Date().toISOString(),
    modifiedAt: metadata.modifiedAt ?? new Date().toISOString(),
    template: metadata.template,
    continuousSettings: metadata.continuousSettings,
    mediaLayout: metadata.mediaLayout,
    fonts: metadata.fonts ?? [],
    resourceNames: metadata.resourceNames ?? {},
    ...(metadata.resourceOrigins ? { resourceOrigins: metadata.resourceOrigins } : {}),
    elements: metadata.elements ?? {},
  };
}
/**
 * The origin as saved in a file: the account part of the key is left empty (`drive::fileId`), so a shared
 * design never names the Drive account or connection it was assembled from.
 */
export function portableOrigin(origin: ResourceOrigin | undefined): ResourceOrigin | undefined {
  const valid = resourceOrigin(origin);
  if (!valid) return undefined;
  const first = valid.key.indexOf(':');
  const second = first < 0 ? -1 : valid.key.indexOf(':', first + 1);
  if (second < 0 || second === first + 1) return valid.key === origin?.key ? origin : valid;
  return { key: valid.key.slice(0, first + 1) + valid.key.slice(second), source: valid.source };
}
/** A resource with its origin made portable; the same object when there is nothing to strip. */
export function portableResource<T extends Resource>(resource: T): T {
  if (!resource.origin) return resource;
  const origin = portableOrigin(resource.origin);
  if (origin === resource.origin) return resource;
  const { origin: _full, ...rest } = resource;
  return (origin ? { ...rest, origin } : rest) as T;
}
/**
 * A document whose resource and font origins no longer name the account, for browser storage. Full keys stay
 * only in memory, in the open document.
 */
export function portableOrigins<T extends Pick<LabelDocument, 'resources' | 'fonts'>>(document: T): T {
  return {
    ...document,
    resources: document.resources.map(portableResource),
    fonts: document.fonts.map(portableResource),
  };
}
function originsOf(resources: Resource[]): Pick<EditorMetadata, 'resourceOrigins'> {
  const entries = resources.flatMap((resource) => {
    const origin = portableOrigin(resource.origin);
    return origin ? [[resource.id, origin] as const] : [];
  });
  return entries.length ? { resourceOrigins: Object.fromEntries(entries) } : {};
}
/** A valid origin, or undefined; documents from other writers may carry anything here. */
export function resourceOrigin(value: unknown): ResourceOrigin | undefined {
  if (!isRecord(value) || typeof value.key !== 'string' || typeof value.source !== 'string') return undefined;
  if (!value.key || value.key.length > 2048 || !/^[a-z][a-z0-9-]*$/.test(value.source)) return undefined;
  return { key: value.key, source: value.source };
}
function originRecord(value: unknown): Record<string, ResourceOrigin> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, item]) => {
      const origin = resourceOrigin(item);
      return origin ? [[id, origin]] : [];
    }),
  );
}

/** Canonical output carries effective group state; private metadata restores intrinsic state. */
export function restoreElementMetadata(
  metadata: EditorMetadata,
  fallback: {
    id: string;
    name: string;
    visible: boolean;
    locked: boolean;
    constraints?: Constraint[];
    dither?: DitherSettings;
    invert: boolean;
  },
) {
  const saved = metadata.elements[fallback.id] ?? { name: fallback.name };
  return {
    name: saved.name,
    visible: saved.visible ?? fallback.visible,
    locked: saved.locked ?? fallback.locked,
    constraints: saved.constraints ?? fallback.constraints,
    fontFamily: saved.fontFamily ?? 'sans-serif',
    fontWeight: saved.fontWeight ?? 400,
    letterSpacing: saved.letterSpacing,
    lineHeight: saved.lineHeight,
    textPathId: saved.textPathId,
    textPathOffset: saved.textPathOffset,
    runs: saved.runs,
    fit: saved.fit ?? 'contain',
    fitToBox: saved.fitToBox,
    dither: saved.dither ?? fallback.dither,
    invert: saved.invert === true || fallback.invert,
    fillGradient: saved.fillGradient,
    fillPattern: saved.fillPattern,
    paint: saved.paint,
    opacity: saved.opacity,
    fallback: saved.fallback,
  };
}

/** Every font resource a text element prints with: its own and its runs'. */
export function textFontIds(document: LabelDocument, element: TextElement): string[] {
  const ids = [textFontId(document, element), ...(element.runs ?? []).map((run) => runFontId(document, element, run))];
  return [...new Set(ids.filter((id): id is string => !!id))];
}
/** The font resource a run prints with, by the same match as its element's. */
export function runFontId(document: LabelDocument, element: TextElement, run: TextRun) {
  if (run.fontFamily === undefined) {
    // Same family and weight; a run that changes only italic takes the face of its own style.
    const style = run.fontStyle ?? element.fontStyle ?? 'normal';
    const own = textFontId(document, element);
    if (style === (document.fonts.find((font) => font.id === own)?.style ?? element.fontStyle ?? 'normal')) return own;
    return (
      document.fonts.find(
        (font) => font.family === element.fontFamily && font.weight === element.fontWeight && font.style === style,
      )?.id ?? own
    );
  }
  return textFontId(document, {
    ...element,
    fontFamily: run.fontFamily,
    fontWeight: run.fontWeight ?? 400,
    fontResourceId: run.fontResourceId,
    fontStyle: run.fontStyle ?? element.fontStyle,
  });
}
/** Use the same implicit font match for template pruning and SDK output. */
export function textFontId(document: LabelDocument, element: TextElement) {
  return (
    element.fontResourceId ??
    document.fonts.find(
      (font) =>
        font.family === element.fontFamily &&
        font.weight === element.fontWeight &&
        font.style === (element.fontStyle ?? 'normal'),
    )?.id ??
    document.fonts.find((font) => font.family === element.fontFamily && font.weight === element.fontWeight)?.id
  );
}

export function ditherSetting(value: unknown): DitherSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const setting = value as { algorithm?: unknown; threshold?: unknown };
  if (
    typeof setting.algorithm !== 'string' ||
    !['auto', 'threshold', 'bayer', 'floyd-steinberg', 'atkinson'].includes(setting.algorithm) ||
    !Number.isInteger(setting.threshold) ||
    Number(setting.threshold) < 0 ||
    Number(setting.threshold) > 255
  )
    return undefined;
  return { algorithm: setting.algorithm as DitherSettings['algorithm'], threshold: Number(setting.threshold) };
}

export function decodeEditorMetadata(value: unknown): Partial<EditorMetadata> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const raw = value as Partial<EditorMetadata>;
  const continuousSettings = continuousMediaSettings(raw.continuousSettings);
  const mediaLayout = mediaLayoutSettings(raw.mediaLayout);
  return {
    ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
    ...(typeof raw.modifiedAt === 'string' ? { modifiedAt: raw.modifiedAt } : {}),
    ...(isTemplate(raw.template) ? { template: structuredClone(raw.template) } : {}),
    ...(continuousSettings ? { continuousSettings } : {}),
    ...(mediaLayout ? { mediaLayout } : {}),
    ...(Array.isArray(raw.fonts) ? { fonts: fontResources(raw.fonts) } : {}),
    ...(isRecord(raw.resourceNames) ? { resourceNames: stringRecord(raw.resourceNames) } : {}),
    ...(isRecord(raw.resourceOrigins) ? { resourceOrigins: originRecord(raw.resourceOrigins) } : {}),
    ...(isRecord(raw.elements) ? { elements: elementMetadata(raw.elements) } : {}),
  };
}
function mediaLayoutSettings(value: unknown): EditorMetadata['mediaLayout'] | undefined {
  if (!isRecord(value)) return undefined;
  const raw = value as {
    bleedMm?: unknown;
    safeArea?: unknown;
    showCutLine?: unknown;
    registrationMarks?: unknown;
    paperColor?: unknown;
  };
  const paperColor = typeof raw.paperColor === 'string' && raw.paperColor.length <= 64 ? raw.paperColor : undefined;
  const safeArea = raw.safeArea;
  const validSafeArea =
    isRecord(safeArea) &&
    ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(safeArea[key])) &&
    Number(safeArea.width) > 0 &&
    Number(safeArea.height) > 0
      ? { x: Number(safeArea.x), y: Number(safeArea.y), width: Number(safeArea.width), height: Number(safeArea.height) }
      : undefined;
  if (
    !Number.isFinite(raw.bleedMm) &&
    !validSafeArea &&
    typeof raw.showCutLine !== 'boolean' &&
    typeof raw.registrationMarks !== 'boolean' &&
    !paperColor
  )
    return undefined;
  return {
    ...(Number.isFinite(raw.bleedMm) ? { bleedMm: Math.max(0, Number(raw.bleedMm)) } : {}),
    ...(validSafeArea ? { safeArea: validSafeArea } : {}),
    ...(typeof raw.showCutLine === 'boolean' ? { showCutLine: raw.showCutLine } : {}),
    ...(typeof raw.registrationMarks === 'boolean' ? { registrationMarks: raw.registrationMarks } : {}),
    ...(paperColor ? { paperColor } : {}),
  };
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function isTemplate(value: unknown): value is LabelDocument['template'] {
  if (
    !isRecord(value) ||
    !Array.isArray(value.fields) ||
    !value.fields.every((field) => typeof field === 'string') ||
    (value.quantityField !== undefined &&
      (typeof value.quantityField !== 'string' || !value.fields.includes(value.quantityField))) ||
    !Array.isArray(value.records) ||
    !Number.isSafeInteger(value.currentRecord)
  )
    return false;
  if (
    value.derived !== undefined &&
    (!Array.isArray(value.derived) ||
      !value.derived.every(
        (item) => isRecord(item) && typeof item.name === 'string' && typeof item.expression === 'string',
      ))
  )
    return false;
  if (
    value.fieldLabels !== undefined &&
    (!isRecord(value.fieldLabels) || !Object.values(value.fieldLabels).every((label) => typeof label === 'string'))
  )
    return false;
  return value.records.every(
    (record) => isRecord(record) && Object.values(record).every((field) => typeof field === 'string'),
  );
}
function continuousMediaSettings(value: unknown): ContinuousMediaSettingsV1 | undefined {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !['fixed', 'fit-content'].includes(String(value.lengthMode)) ||
    !['per-record', 'uniform-longest'].includes(String(value.batchLengthMode))
  )
    return undefined;
  const numbers = ['fixedLengthMm', 'leadingMarginMm', 'trailingMarginMm'] as const;
  if (!numbers.every((key) => Number.isFinite(value[key]) && Number(value[key]) >= 0)) return undefined;
  for (const key of ['preferredMinimumLengthMm', 'preferredMaximumLengthMm'] as const)
    if (value[key] !== undefined && (!Number.isFinite(value[key]) || Number(value[key]) <= 0)) return undefined;
  return {
    version: 1,
    lengthMode: value.lengthMode as ContinuousMediaSettingsV1['lengthMode'],
    fixedLengthMm: Number(value.fixedLengthMm),
    leadingMarginMm: Number(value.leadingMarginMm),
    trailingMarginMm: Number(value.trailingMarginMm),
    ...(value.preferredMinimumLengthMm === undefined
      ? {}
      : { preferredMinimumLengthMm: Number(value.preferredMinimumLengthMm) }),
    ...(value.preferredMaximumLengthMm === undefined
      ? {}
      : { preferredMaximumLengthMm: Number(value.preferredMaximumLengthMm) }),
    batchLengthMode: value.batchLengthMode as ContinuousMediaSettingsV1['batchLengthMode'],
  };
}
function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}
function fontResources(value: unknown): FontResource[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (font): font is FontResource =>
        isRecord(font) &&
        typeof font.id === 'string' &&
        typeof font.name === 'string' &&
        typeof font.mimeType === 'string' &&
        typeof font.sha256 === 'string' &&
        typeof font.data === 'string' &&
        typeof font.family === 'string' &&
        Number.isFinite(font.weight) &&
        (font.style === 'normal' || font.style === 'italic'),
    )
    .map(({ origin, ...font }) => {
      const valid = resourceOrigin(origin);
      return valid ? { ...font, origin: valid } : font;
    });
}
function elementMetadata(value: unknown): EditorMetadata['elements'] {
  if (!isRecord(value)) return {};
  const result: EditorMetadata['elements'] = {};
  for (const [id, item] of Object.entries(value)) {
    if (!isRecord(item)) continue;
    const dither = ditherSetting(item.dither);
    const constraints = editorConstraints(item.constraints);
    const fallback = fallbackElement(item.fallback);
    const fillGradient = gradientSetting(item.fillGradient);
    const fillPattern = patternSetting(item.fillPattern);
    const paint = paintSetting(item.paint);
    result[id] = {
      name: typeof item.name === 'string' ? item.name : id,
      ...(typeof item.visible === 'boolean' ? { visible: item.visible } : {}),
      ...(typeof item.locked === 'boolean' ? { locked: item.locked } : {}),
      ...(typeof item.fontFamily === 'string' ? { fontFamily: item.fontFamily } : {}),
      ...(Number.isFinite(item.fontWeight) ? { fontWeight: Number(item.fontWeight) } : {}),
      ...(Number.isFinite(item.letterSpacing) ? { letterSpacing: Number(item.letterSpacing) } : {}),
      ...(Number.isFinite(item.lineHeight) && Number(item.lineHeight) > 0
        ? { lineHeight: Number(item.lineHeight) }
        : {}),
      ...(typeof item.textPathId === 'string' ? { textPathId: item.textPathId } : {}),
      ...(Number.isFinite(item.textPathOffset)
        ? { textPathOffset: Math.max(0, Math.min(100, Number(item.textPathOffset))) }
        : {}),
      ...(textRuns(item.runs) ? { runs: textRuns(item.runs) } : {}),
      ...(['contain', 'cover', 'stretch'].includes(String(item.fit)) ? { fit: String(item.fit) } : {}),
      ...(item.fitToBox === true ? { fitToBox: true } : {}),
      ...(dither ? { dither } : {}),
      ...(typeof item.invert === 'boolean' ? { invert: item.invert } : {}),
      ...(fillGradient ? { fillGradient } : {}),
      ...(fillPattern ? { fillPattern } : {}),
      ...(paint ? { paint } : {}),
      ...(Number.isFinite(item.opacity) ? { opacity: Math.max(0, Math.min(1, Number(item.opacity))) } : {}),
      ...(constraints ? { constraints } : {}),
      ...(fallback ? { fallback } : {}),
    };
  }
  return result;
}
export function gradientSetting(value: unknown): FillGradient | undefined {
  if (!isRecord(value) || !['linear', 'radial'].includes(String(value.type)) || !Array.isArray(value.stops))
    return undefined;
  const stops = value.stops.flatMap((stop) => {
    if (!isRecord(stop) || !Number.isFinite(stop.offset) || typeof stop.color !== 'string') return [];
    return [
      {
        offset: Math.max(0, Math.min(1, Number(stop.offset))),
        color: stop.color,
        ...(Number.isFinite(stop.opacity) ? { opacity: Math.max(0, Math.min(1, Number(stop.opacity))) } : {}),
      },
    ];
  });
  return stops.length >= 2
    ? { type: value.type as FillGradient['type'], angle: Number.isFinite(value.angle) ? Number(value.angle) : 0, stops }
    : undefined;
}
export function patternSetting(value: unknown): FillPattern | undefined {
  if (
    !isRecord(value) ||
    !['dots', 'diagonal', 'grid'].includes(String(value.type)) ||
    typeof value.foreground !== 'string' ||
    typeof value.background !== 'string' ||
    !Number.isFinite(value.scale)
  )
    return undefined;
  return {
    type: value.type as FillPattern['type'],
    foreground: value.foreground,
    background: value.background,
    scale: Math.max(0.5, Math.min(20, Number(value.scale))),
  };
}
/** Saved runs, field by field; anything malformed drops the runs rather than guessing. */
export function textRuns(value: unknown): TextRun[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const runs: TextRun[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.text !== 'string') return undefined;
    runs.push({
      text: item.text,
      ...(typeof item.fontFamily === 'string' ? { fontFamily: item.fontFamily } : {}),
      ...(Number.isFinite(item.fontWeight) ? { fontWeight: Number(item.fontWeight) } : {}),
      ...(typeof item.fontResourceId === 'string' ? { fontResourceId: item.fontResourceId } : {}),
      ...(Number.isFinite(item.fontSize) && Number(item.fontSize) > 0 ? { fontSize: Number(item.fontSize) } : {}),
      ...(typeof item.color === 'string' ? { color: item.color } : {}),
      ...(item.fontStyle === 'italic' || item.fontStyle === 'normal' ? { fontStyle: item.fontStyle } : {}),
      ...(typeof item.underline === 'boolean' ? { underline: item.underline } : {}),
      ...(Number.isFinite(item.letterSpacing) ? { letterSpacing: Number(item.letterSpacing) } : {}),
    });
  }
  return runs;
}
function fallbackElement(value: unknown): EditableFallback | undefined {
  if (
    !isRecord(value) ||
    !['polygon', 'star', 'path', 'rectangle', 'ellipse', 'triangle', 'line'].includes(String(value.type))
  )
    return undefined;
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || !isRecord(value.transform)) return undefined;
  return structuredClone(value) as unknown as EditableFallback;
}
function editorConstraints(value: unknown): Constraint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: Constraint[] = [];
  for (const item of value) {
    if (!isRecord(item) || !['inside-media', 'aspect', 'min-size', 'zone'].includes(String(item.kind))) continue;
    result.push({
      kind: item.kind as Constraint['kind'],
      ...(typeof item.value === 'number' || typeof item.value === 'string' ? { value: item.value } : {}),
    });
  }
  return result;
}
