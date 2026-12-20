// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  assertV4Document,
  defaultDocument,
  type Bounds,
  type DitherSettings,
  type LabelDocument,
  type LabelElement,
  type Resource,
  isEffectivelyLocked,
  isEffectivelyVisible,
} from './model.js';
import { allFieldNames } from './template/derived.js';
import {
  encodeEditorMetadata,
  decodeEditorMetadata,
  ditherSetting,
  textFontId,
  completeEditorMetadata,
  restoreElementMetadata,
  restoreTemplate,
  isRecord,
} from './editor-metadata.js';
import { thermalSvgResource, type ThermalElement } from './thermal-svg.js';
import { thermalQrResource } from './thermal-qr.js';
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
export interface SdkDocument {
  version: 4;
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
  };
};
/** The canvas always letterboxes SVGs and contain-fit images, so the printer must keep the same ratio instead of stretching artwork to the element box. */
const rendersContained = (element: LabelElement): boolean =>
  element.type === 'svg' || (element.type === 'image' && element.fit === 'contain');
export function toSdkDocument(document: LabelDocument): SdkDocument {
  return sdkDocument(document, false);
}

/** Only convert fitted QR codes after record substitution. Files keep the editable QR data. */
export function toThermalDocument(document: LabelDocument): SdkDocument {
  return sdkDocument(document, true);
}

function sdkDocument(document: LabelDocument, thermal: boolean): SdkDocument {
  assertV4Document(document);
  const generatedResources = document.elements
    .filter(
      (element): element is ThermalElement =>
        element.type === 'polygon' || element.type === 'star' || element.type === 'path',
    )
    .map(thermalSvgResource);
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
          letterSpacing: element.letterSpacing,
          lineHeight: element.lineHeight,
          textPathId: element.textPathId,
          textPathOffset: element.textPathOffset,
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
        return { ...base, type: 'line', strokeWidth: mm(element.strokeWidth) };
      case 'rectangle':
      case 'ellipse':
      case 'triangle':
        return { ...base, type: element.type, strokeWidth: mm(element.strokeWidth), fill: element.filled };
      case 'polygon':
      case 'star':
      case 'path':
        return { ...base, type: 'svg', resource: generatedByElement.get(element.id)!.id };
      case 'barcode':
        return {
          ...base,
          type: 'barcode',
          data: element.value,
          symbology: element.symbology === 'upca' ? 'upc-a' : element.symbology,
          humanReadable: element.showText,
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
        };
      case 'group':
        return { ...base, type: 'group', children: element.childIds };
    }
  });
  return {
    version: 4,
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
  } as Omit<LabelElement, 'type'>;
};
export function fromSdkDocument(value: unknown): LabelDocument {
  if (!value || typeof value !== 'object') throw new Error('Document must be an object');
  const sdk = value as Partial<SdkDocument>;
  if (
    sdk.version !== 4 ||
    !sdk.media ||
    sdk.media.unit !== 'micrometre' ||
    !sdk.coordinateSystem ||
    !Array.isArray(sdk.elements) ||
    !Array.isArray(sdk.resources)
  )
    throw new Error('Invalid canonical v4 document');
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
    if (saved.fallback && raw.type === 'svg') return { ...saved.fallback, ...base };
    const type = String(raw.type);
    if (type === 'text')
      return {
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
        letterSpacing: saved.letterSpacing,
        lineHeight: saved.lineHeight,
        textPathId: saved.textPathId,
        textPathOffset: saved.textPathOffset,
      };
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
      };
    if (type === 'qr-code' || type === 'qr')
      return {
        ...base,
        type: 'qr',
        value: String(raw.data ?? ''),
        errorCorrection: raw.errorCorrection,
        ...(saved.fitToBox ? { fitToBox: true } : {}),
        ...(typeof raw.quietZone === 'number' ? { quietZone: raw.quietZone } : {}),
      };
    if (type === 'group') return { ...base, type: 'group', childIds: raw.children };
    return {
      ...base,
      ...gradient,
      ...pattern,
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
      ...(complete.mediaLayout?.registrationMarks !== undefined
        ? { registrationMarks: complete.mediaLayout.registrationMarks }
        : {}),
      ...(zones?.length ? { zones } : {}),
      ...(complete.continuousSettings ? { continuousSettings: complete.continuousSettings } : {}),
    },
    coordinateSystem: seed.coordinateSystem,
    elements,
    resources: resources.filter((resource) => !editorFonts.some((font) => font.id === resource.id)),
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
