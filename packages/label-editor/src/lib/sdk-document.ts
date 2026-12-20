// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  assertV4Document,
  defaultDocument,
  type Bounds,
  type DitherSettings,
  type LabelDocument,
  type LabelElement,
  type Resource,
  type TextElement,
  type TextRun,
  isEffectivelyLocked,
  isEffectivelyVisible,
} from './model.js';
import { allFieldNames } from './template/derived.js';
import {
  encodeEditorMetadata,
  decodeEditorMetadata,
  ditherSetting,
  textFontId,
  runFontId,
  completeEditorMetadata,
  restoreElementMetadata,
  restoreTemplate,
  isRecord,
} from './editor-metadata.js';
import { printsAsSvg, thermalSvgResource } from './thermal-svg.js';
import { thermalQrResource } from './thermal-qr.js';
import { fromSdkColour, sdkColour } from './sdk-colour.js';
import { normalizeRuns } from './text-runs.js';
import { runsDrawing } from './text-runs-svg.js';
export interface SdkBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SdkResource {
  id: string;
  mediaType: string;
  sha256: string;
  dataBase64: string;
}
/** v5 is v4 plus optional colour, opacity and text-spacing fields; agents that predate it read only v4. */
export type SdkVersion = 4 | 5;
export interface SdkDocument {
  version: SdkVersion;
  name: string;
  media: {
    width: number;
    height: number;
    unit: 'micrometre';
    dpi: number;
    orientation: 'portrait' | 'landscape';
    printableBounds: SdkBounds;
    shape: 'rectangle' | 'round';
    continuous: boolean;
    zones: { id: string; bounds: SdkBounds; cloneOf?: string | null }[];
    background?: string;
  };
  coordinateSystem: { unit: 'micrometre'; origin: 'top-left'; rounding: 'half-away-from-zero' };
  elements: Record<string, unknown>[];
  resources: SdkResource[];
  fields: { key: string; label: string }[];
  extensions: Record<string, unknown>;
}
const mm = (value: number) => Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5);
const fromMm = (value: number) => value / 1000;
const bounds = (value: Bounds): SdkBounds => ({
  x: mm(value.x),
  y: mm(value.y),
  width: mm(value.width),
  height: mm(value.height),
});
const fromBounds = (value: SdkBounds): Bounds => ({
  x: fromMm(value.x),
  y: fromMm(value.y),
  width: fromMm(value.width),
  height: fromMm(value.height),
});
/** The canvas draws text with a CSS line height of 1.2 unless the element sets one. */
const defaultLineHeight = 1.2;
const lineHeightPermille = (value: number | undefined) => Math.round((value ?? defaultLineHeight) * 1000);
const opacityPermille = (value: number | undefined) =>
  value !== undefined && value < 1 ? Math.round(Math.max(0, value) * 1000) : undefined;
/** Leaves a field out when it has no value, so documents only carry what they use. */
const optional = <T>(key: string, value: T | undefined): Record<string, T> =>
  value === undefined ? {} : { [key]: value };
const common = (element: LabelElement, document: LabelDocument) => {
  const transform = element.type === 'group' ? { ...element.transform, x: 0, y: 0, rotation: 0 } : element.transform;
  return {
    id: element.id,
    transform: { ...bounds(transform), rotationMillidegrees: Math.round(transform.rotation * 1000) },
    zOrder: element.zIndex,
    visible: isEffectivelyVisible(document, element),
    locked: isEffectivelyLocked(document, element),
    groupId: element.groupId ?? null,
    constraints:
      element.constraints || rendersContained(element)
        ? {
            preserveAspect:
              rendersContained(element) || (element.constraints?.some((item) => item.kind === 'aspect') ?? false),
            zone: String(element.constraints?.find((item) => item.kind === 'zone')?.value ?? '') || null,
          }
        : null,
    ...optional('opacityPermille', opacityPermille(element.opacity)),
  };
};
/** The canvas always letterboxes SVGs and contain-fit images, so the printer must keep the same ratio instead of stretching artwork to the element box. */
const rendersContained = (element: LabelElement): boolean =>
  element.type === 'svg' || (element.type === 'image' && element.fit === 'contain');
/** Writes SDK document v5; pass the result through `downgradeSdkDocument` for a reader that only knows v4. */
export function toSdkDocument(document: LabelDocument): SdkDocument {
  return sdkDocument(document, false);
}

/** Only convert fitted QR codes after record substitution. Files keep the editable QR data. */
export function toThermalDocument(document: LabelDocument): SdkDocument {
  return sdkDocument(document, true);
}

const version5ElementFields = [
  'color',
  'fillColor',
  'strokeColor',
  'opacityPermille',
  'letterSpacing',
  'lineHeightPermille',
  'fontStyle',
  'underline',
  'runs',
];
/**
 * The same document for an SDK that only reads v4: colours, opacity and text spacing are left out,
 * so it prints in black at full strength. The editor state extension still carries them.
 */
export function downgradeSdkDocument(sdk: SdkDocument): SdkDocument {
  if (sdk.version === 4) return sdk;
  const { background: _background, ...media } = sdk.media;
  const drawings: SdkResource[] = [];
  return {
    ...sdk,
    version: 4,
    media,
    elements: sdk.elements.map((element) => {
      // Styled runs would collapse to one style and reflow, so they travel as a drawing of
      // their outlines. Only text whose runs all have no embedded face falls back to plain text.
      const drawing = element.type === 'text' && element.runs ? runsDrawing(element, sdk.resources) : undefined;
      if (drawing) {
        while ([...sdk.resources, ...drawings].some((resource) => resource.id === drawing.id)) drawing.id += '-runs';
        drawings.push({
          id: drawing.id,
          mediaType: drawing.mimeType,
          sha256: drawing.sha256,
          dataBase64: drawing.data,
        });
        const { id, transform, zOrder, visible, locked, groupId, constraints } = element;
        return { id, transform, zOrder, visible, locked, groupId, constraints, type: 'svg', resource: drawing.id };
      }
      const copy = { ...element };
      for (const field of version5ElementFields) delete copy[field];
      // v4 needs a visible outline on every shape; v5 allows a fill without one.
      if (copy.fill === true && copy.strokeWidth === 0) copy.strokeWidth = 1;
      return copy;
    }),
    resources: [...sdk.resources, ...drawings],
  };
}

/** The printable form of a text element's runs: SDK fields, faces as font resources. */
function sdkRuns(document: Pick<LabelDocument, 'fonts'>, element: TextElement) {
  const runs = normalizeRuns(element);
  if (!runs) return undefined;
  const own = textFontId(document as LabelDocument, element);
  return runs.map((run) => {
    // A run names its face only when it prints in another one; null is the built-in face.
    const face = runFontId(document as LabelDocument, element, run);
    return {
      text: run.text,
      ...(face !== own ? { fontResource: face ?? null } : {}),
      ...optional('fontSize', run.fontSize !== undefined ? mm(run.fontSize) : undefined),
      ...optional('color', sdkColour(run.color)),
      ...optional('fontStyle', run.fontStyle),
      ...optional('underline', run.underline),
      ...optional('letterSpacing', run.letterSpacing !== undefined ? mm(run.letterSpacing) : undefined),
    };
  });
}
/** Editor runs from SDK runs written by another program: faces from the label's fonts. */
function editorRuns(value: unknown, fonts: LabelDocument['fonts']): TextRun[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  return value.map((raw: Record<string, unknown>) => {
    const font = fonts.find((item) => item.id === raw.fontResource);
    return {
      text: String(raw.text ?? ''),
      ...(font ? { fontFamily: font.family, fontWeight: font.weight, fontResourceId: font.id } : {}),
      ...(raw.fontResource === null ? { fontFamily: 'sans-serif', fontWeight: 400 } : {}),
      ...optional('fontSize', number(raw.fontSize) !== undefined ? fromMm(number(raw.fontSize)!) : undefined),
      ...optional('color', fromSdkColour(raw.color)),
      ...optional('fontStyle', raw.fontStyle === 'italic' || raw.fontStyle === 'normal' ? raw.fontStyle : undefined),
      ...optional('underline', typeof raw.underline === 'boolean' ? raw.underline : undefined),
      ...optional(
        'letterSpacing',
        number(raw.letterSpacing) !== undefined ? fromMm(number(raw.letterSpacing)!) : undefined,
      ),
    };
  });
}

function sdkDocument(document: LabelDocument, thermal: boolean): SdkDocument {
  assertV4Document(document);
  const generatedResources = document.elements.filter(printsAsSvg).map(thermalSvgResource);
  const allResources = [
    ...document.resources,
    ...document.fonts.filter((font) => !document.resources.some((resource) => resource.id === font.id)),
    ...generatedResources,
  ];
  const generatedByElement = new Map(
    generatedResources.map((resource) => [resource.id.replace(/^thermal-svg-/, ''), resource]),
  );
  const metadata = encodeEditorMetadata(document, allResources);
  const images = document.elements.filter((element) => element.type === 'image');
  const preservedDither = document.extensions?.['makersbrain.render:dither'];
  const preferred =
    images.find((element) => element.dither?.algorithm === 'floyd-steinberg') ??
    images.find((element) => element.dither?.algorithm === 'atkinson') ??
    images.find((element) => element.dither?.algorithm === 'bayer') ??
    images.find((element) => element.dither);
  const thermalDither = mergeDither(preservedDither, preferred?.dither);
  const imageRendering = mergeImageRendering(document.extensions?.['makersbrain.render:images'], images);
  const elements = document.elements.map((element) => {
    const base = common(element, document);
    const drawing = generatedByElement.get(element.id);
    if (drawing) {
      // The drawing carries the element's opacity itself, which also keeps it on v4 agents.
      const { opacityPermille: _opacity, ...rest } = base as typeof base & { opacityPermille?: number };
      return { ...rest, type: 'svg', resource: drawing.id };
    }
    switch (element.type) {
      case 'text':
        return {
          ...base,
          type: 'text',
          text: element.text,
          fontResource: textFontId(document, element) ?? null,
          fontSize: mm(element.fontSize),
          horizontalAlign: element.horizontalAlign,
          verticalAlign: element.verticalAlign,
          overflow: element.overflow,
          // Text paths only exist in SVG export; the editor state keeps them.
          ...optional('color', sdkColour(element.color)),
          ...optional('fontStyle', element.fontStyle === 'italic' ? 'italic' : undefined),
          ...optional('underline', element.underline ? true : undefined),
          ...optional('letterSpacing', element.letterSpacing ? mm(element.letterSpacing) : undefined),
          lineHeightPermille: lineHeightPermille(element.lineHeight),
          ...optional('runs', sdkRuns(document, element)),
        };
      case 'image':
        return {
          ...base,
          type: 'image',
          resource: element.resourceId,
          crop: element.crop ? bounds(element.crop) : null,
        };
      case 'svg':
        return { ...base, type: 'svg', resource: element.resourceId };
      case 'line':
        return {
          ...base,
          type: 'line',
          strokeWidth: mm(element.strokeWidth),
          ...optional('strokeColor', sdkColour(element.strokeColor)),
        };
      case 'rectangle':
      case 'ellipse':
      case 'triangle':
        return {
          ...base,
          type: element.type,
          strokeWidth: mm(element.strokeWidth),
          fill: element.filled,
          ...optional('fillColor', element.filled ? sdkColour(element.fillColor) : undefined),
          ...optional('strokeColor', sdkColour(element.strokeColor)),
        };
      case 'polygon':
      case 'star':
      case 'path':
        throw new Error(`${element.type} ${element.id} has no SVG drawing`);
      case 'barcode':
        return {
          ...base,
          type: 'barcode',
          data: element.value,
          symbology: element.symbology === 'upca' ? 'upc-a' : element.symbology,
          humanReadable: element.showText,
          ...optional('color', sdkColour(element.color)),
        };
      case 'qr':
        if (thermal && element.fitToBox && base.visible) {
          const { width, height } = base.transform;
          const dots = Math.round((Math.min(width, height) * document.media.dpi) / 25400);
          const resource = thermalQrResource(element, dots);
          while (allResources.some((existing) => existing.id === resource.id)) resource.id += '-qr';
          allResources.push(resource);
          return {
            ...base,
            type: 'svg',
            resource: resource.id,
            constraints: { ...base.constraints, preserveAspect: true },
          };
        }
        // Only written when set: older SDKs reject unknown element fields.
        return {
          ...base,
          type: 'qr-code',
          data: element.value,
          errorCorrection: element.errorCorrection,
          ...(element.quietZone !== undefined ? { quietZone: element.quietZone } : {}),
          ...optional('color', sdkColour(element.color)),
        };
      case 'group':
        return { ...base, type: 'group', children: element.childIds };
    }
  });
  return {
    version: 5,
    name: document.title,
    media: {
      width: mm(document.media.width),
      height: mm(document.media.height),
      unit: 'micrometre',
      dpi: document.media.dpi,
      orientation: document.media.orientation,
      printableBounds: bounds(document.media.printableBounds),
      shape: document.media.shape === 'round' ? 'round' : 'rectangle',
      continuous: document.media.shape === 'continuous',
      zones: (document.media.zones ?? []).map((zone) => ({
        id: zone.id,
        bounds: bounds(zone),
        cloneOf: zone.cloneOf ?? null,
      })),
      ...optional('background', sdkColour(document.media.background)),
    },
    coordinateSystem: { unit: 'micrometre', origin: 'top-left', rounding: 'half-away-from-zero' },
    elements,
    resources: allResources.map((resource) => ({
      id: resource.id,
      mediaType: resource.mimeType,
      sha256: resource.sha256,
      dataBase64: resource.data,
    })),
    fields: allFieldNames(document.template).map((key) => ({
      key,
      label: document.template?.fieldLabels?.[key] ?? key,
    })),
    extensions: {
      ...(document.extensions ?? {}),
      'makersbrain.render:dither': thermalDither,
      ...(Object.keys(imageRendering).length ? { 'makersbrain.render:images': imageRendering } : {}),
      'makersbrain.editor:state': metadata,
    },
  };
}
const sdkCommon = (
  raw: Record<string, unknown>,
  saved: ReturnType<typeof restoreElementMetadata>,
): Omit<LabelElement, 'type'> => {
  const transform = raw.transform as SdkBounds & { rotationMillidegrees?: number };
  const constraints = saved.constraints;
  return {
    id: String(raw.id),
    name: saved.name,
    transform: { ...fromBounds(transform), rotation: fromMm(transform.rotationMillidegrees ?? 0) },
    zIndex: Number(raw.zOrder),
    visible: saved.visible,
    locked: saved.locked,
    ...(raw.groupId ? { groupId: String(raw.groupId) } : {}),
    ...(constraints ? { constraints } : {}),
    ...optional(
      'opacity',
      lossless(saved.opacity, raw.opacityPermille, opacityPermille, (value) =>
        typeof value === 'number' ? value / 1000 : undefined,
      ),
    ),
  } as Omit<LabelElement, 'type'>;
};
/**
 * The editor state keeps exact editor values (any CSS colour, unrounded millimetres); the SDK
 * fields keep their printable form. The saved value wins while it still encodes to the SDK
 * field, so a document changed by another program reads back with that program's change.
 */
const lossless = <T>(
  saved: T | undefined,
  sdkValue: unknown,
  encode: (value: T | undefined) => unknown,
  decode: (value: unknown) => T | undefined,
): T | undefined => (sdkValue === undefined || encode(saved) === sdkValue ? saved : decode(sdkValue));
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
/**
 * Saved editor runs win while they still print as the document's runs; otherwise another
 * program changed them and the document's runs are read instead.
 */
function textWithRuns(
  element: TextElement,
  saved: TextRun[] | undefined,
  raw: unknown,
  fonts: LabelDocument['fonts'],
): TextElement {
  const same = saved && JSON.stringify(sdkRuns({ fonts }, { ...element, runs: saved })) === JSON.stringify(raw);
  const runs = same ? saved : editorRuns(raw, fonts);
  const normal = runs ? normalizeRuns({ ...element, runs }) : undefined;
  return normal ? { ...element, runs: normal } : element;
}
export function fromSdkDocument(value: unknown): LabelDocument {
  if (!value || typeof value !== 'object') throw new Error('Document must be an object');
  const sdk = value as Partial<SdkDocument>;
  if (
    (sdk.version !== 4 && sdk.version !== 5) ||
    !sdk.media ||
    sdk.media.unit !== 'micrometre' ||
    !sdk.coordinateSystem ||
    !Array.isArray(sdk.elements) ||
    !Array.isArray(sdk.resources)
  )
    throw new Error('Invalid canonical document: expected version 4 or 5');
  const metadata = decodeEditorMetadata(sdk.extensions?.['makersbrain.editor:state']);
  const seed = defaultDocument();
  const complete = completeEditorMetadata(metadata);
  const resources: Resource[] = sdk.resources.map((resource) => ({
    id: resource.id,
    name: complete.resourceNames[resource.id] ?? resource.id,
    mimeType: resource.mediaType,
    sha256: resource.sha256,
    data: resource.dataBase64,
    ...(complete.resourceOrigins?.[resource.id] ? { origin: complete.resourceOrigins[resource.id] } : {}),
  }));
  const globalDither = ditherSetting(sdk.extensions?.['makersbrain.render:dither']);
  const imageRendering = renderImages(sdk.extensions?.['makersbrain.render:images']);
  /** Drawings generated for printing; the editor rebuilds them from the saved element. */
  const redrawn = new Set<string>();
  const elements = sdk.elements.map((raw) => {
    const saved = restoreElementMetadata(complete, {
      id: String(raw.id),
      name: String(raw.type),
      visible: raw.visible !== false,
      locked: raw.locked === true,
      constraints: canonicalConstraints(raw.constraints),
      dither: globalDither,
      invert: imageInvert(imageRendering[String(raw.id)]),
    });
    const base = sdkCommon(raw, saved);
    const gradient = saved.fillGradient ? { fillGradient: saved.fillGradient } : {};
    const pattern = saved.fillPattern ? { fillPattern: saved.fillPattern } : {};
    if (saved.fallback && raw.type === 'svg') {
      redrawn.add(String(raw.resource));
      return { ...saved.fallback, ...base };
    }
    const type = String(raw.type);
    if (type === 'text') {
      const text = {
        ...base,
        type: 'text',
        text: String(raw.text ?? ''),
        fontFamily: saved.fontFamily,
        fontResourceId: typeof raw.fontResource === 'string' ? raw.fontResource : undefined,
        fontSize: fromMm(Number(raw.fontSize)),
        fontWeight: saved.fontWeight,
        horizontalAlign: raw.horizontalAlign,
        verticalAlign: raw.verticalAlign,
        overflow: raw.overflow,
        ...optional('color', fromSdkColour(raw.color)),
        ...optional('fontStyle', raw.fontStyle === 'italic' ? 'italic' : undefined),
        ...optional('underline', raw.underline === true ? true : undefined),
        letterSpacing: lossless(
          saved.letterSpacing,
          raw.letterSpacing,
          (value) => (value ? mm(value) : undefined),
          (value) => (number(value) ? fromMm(number(value)!) : undefined),
        ),
        lineHeight: lossless(saved.lineHeight, raw.lineHeightPermille, lineHeightPermille, (value) =>
          number(value) ? number(value)! / 1000 : undefined,
        ),
        textPathId: saved.textPathId,
        textPathOffset: saved.textPathOffset,
      } as TextElement;
      return textWithRuns(text, saved.runs, raw.runs, complete.fonts);
    }
    if (type === 'image') {
      return {
        ...base,
        type: 'image',
        resourceId: String(raw.resource),
        fit: saved.fit,
        ...(raw.crop ? { crop: fromBounds(raw.crop as SdkBounds) } : {}),
        dither: saved.dither,
        invert: saved.invert,
      };
    }
    if (type === 'svg') return { ...base, type: 'svg', resourceId: String(raw.resource) };
    if (type === 'barcode')
      return {
        ...base,
        type: 'barcode',
        value: String(raw.data ?? ''),
        symbology: raw.symbology === 'upc-a' ? 'upca' : raw.symbology,
        showText: raw.humanReadable === true,
        ...optional('color', fromSdkColour(raw.color)),
      };
    if (type === 'qr-code' || type === 'qr')
      return {
        ...base,
        type: 'qr',
        value: String(raw.data ?? ''),
        errorCorrection: raw.errorCorrection,
        ...(saved.fitToBox ? { fitToBox: true } : {}),
        ...(typeof raw.quietZone === 'number' ? { quietZone: raw.quietZone } : {}),
        ...optional('color', fromSdkColour(raw.color)),
      };
    if (type === 'group') return { ...base, type: 'group', childIds: raw.children };
    const filled = raw.fill === true;
    const fillColor = lossless(
      saved.paint?.fillColor,
      raw.fillColor,
      (value) => (filled ? sdkColour(value) : undefined),
      fromSdkColour,
    );
    const strokeColor = lossless(saved.paint?.strokeColor, raw.strokeColor, sdkColour, fromSdkColour);
    return {
      ...base,
      ...gradient,
      ...pattern,
      ...saved.paint,
      ...optional('fillColor', fillColor),
      ...optional('strokeColor', strokeColor),
      type,
      strokeWidth: fromMm(Number(raw.strokeWidth ?? 0)),
      filled: raw.fill === true,
    };
  }) as LabelElement[];
  const editorFonts = complete.fonts.map((font) =>
    resources.find((resource) => resource.id === font.id) ? font : { ...font },
  );
  const zones = sdk.media.zones?.map((zone) => ({
    id: zone.id,
    name: zone.id,
    ...fromBounds(zone.bounds),
    ...(zone.cloneOf ? { cloneOf: zone.cloneOf } : {}),
  }));
  const interpreted = new Set([
    'makersbrain.editor:state',
    ...(metadata.id && metadata.elements ? ['makersbrain.render:dither', 'makersbrain.render:images'] : []),
  ]);
  const extensions = structuredClone(
    Object.fromEntries(Object.entries(sdk.extensions ?? {}).filter(([key]) => !interpreted.has(key))),
  );
  const canonicalFields = sdk.fields ?? [];
  const canonicalLabels = Object.fromEntries(canonicalFields.map((field) => [field.key, field.label]));
  const template = complete.template
    ? restoreTemplate({
        ...complete.template,
        fields: canonicalFields.length ? canonicalFields.map((field) => field.key) : complete.template.fields,
        fieldLabels: { ...(complete.template.fieldLabels ?? {}), ...canonicalLabels },
      })
    : canonicalFields.length
      ? {
          fields: canonicalFields.map((field) => field.key),
          fieldLabels: canonicalLabels,
          records: [],
          currentRecord: 0,
        }
      : undefined;
  const document: LabelDocument = {
    version: 4,
    id: complete.id,
    title: sdk.name ?? 'Untitled label',
    media: {
      width: fromMm(sdk.media.width),
      height: fromMm(sdk.media.height),
      unit: 'mm',
      dpi: sdk.media.dpi,
      orientation: sdk.media.orientation,
      printableBounds: fromBounds(sdk.media.printableBounds),
      shape: sdk.media.continuous ? 'continuous' : sdk.media.shape,
      ...(complete.mediaLayout?.bleedMm !== undefined ? { bleedMm: complete.mediaLayout.bleedMm } : {}),
      ...(complete.mediaLayout?.safeArea ? { safeArea: complete.mediaLayout.safeArea } : {}),
      ...(complete.mediaLayout?.showCutLine !== undefined ? { showCutLine: complete.mediaLayout.showCutLine } : {}),
      ...(complete.mediaLayout?.paperColor ? { paperColor: complete.mediaLayout.paperColor } : {}),
      ...(complete.mediaLayout?.registrationMarks !== undefined
        ? { registrationMarks: complete.mediaLayout.registrationMarks }
        : {}),
      ...(zones?.length ? { zones } : {}),
      ...(complete.continuousSettings ? { continuousSettings: complete.continuousSettings } : {}),
      ...optional('background', fromSdkColour(sdk.media.background)),
    },
    coordinateSystem: seed.coordinateSystem,
    elements,
    resources: resources.filter(
      (resource) => !editorFonts.some((font) => font.id === resource.id) && !redrawn.has(resource.id),
    ),
    fonts: editorFonts,
    ...(template ? { template } : {}),
    ...(Object.keys(extensions).length ? { extensions } : {}),
    createdAt: complete.createdAt,
    modifiedAt: complete.modifiedAt,
  };
  assertV4Document(document);
  return document;
}

function renderImages(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}
function imageInvert(value: unknown): boolean {
  return (
    !!value && typeof value === 'object' && !Array.isArray(value) && (value as { invert?: unknown }).invert === true
  );
}
function mergeImageRendering(
  value: unknown,
  images: Extract<LabelElement, { type: 'image' }>[],
): Record<string, unknown> {
  const result = structuredClone(renderImages(value));
  for (const image of images) {
    const saved = result[image.id];
    const entry =
      saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...(saved as Record<string, unknown>) } : {};
    if (image.invert) entry.invert = true;
    else delete entry.invert;
    if (Object.keys(entry).length) result[image.id] = entry;
    else delete result[image.id];
  }
  return result;
}
function mergeDither(preserved: unknown, selected: DitherSettings | undefined): unknown {
  if (isRecord(preserved)) return { ...structuredClone(preserved), ...(selected ?? {}) };
  return selected ?? preserved ?? { algorithm: 'auto', threshold: 128 };
}
function canonicalConstraints(value: unknown): LabelElement['constraints'] | undefined {
  if (!isRecord(value)) return undefined;
  const constraints: NonNullable<LabelElement['constraints']> = [];
  if (value.preserveAspect === true) constraints.push({ kind: 'aspect' });
  if (typeof value.zone === 'string' && value.zone) constraints.push({ kind: 'zone', value: value.zone });
  return constraints;
}
