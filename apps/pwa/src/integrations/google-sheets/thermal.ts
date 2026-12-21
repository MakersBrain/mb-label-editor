// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  defaultDocument,
  continuousSettings,
  resolveContinuousDocument,
  type ImageElement,
  type LabelDocument,
  type PrinterSdk,
  type Resource,
} from '@makersbrain/studio-editor';
import { decodePng, imageDocument, pngResource } from '@makersbrain/studio-editor/engine';

type Renderer = Pick<PrinterSdk, 'exportPng' | 'measure'>;

/** Match the SDK's integer contain fit, so white space outside the image stays transparent to other layers. */
function logoSize(image: ImageElement, resource: Resource, dpi: number) {
  if (resource.mimeType !== 'image/png' || !resource.data.startsWith('iVBORw0KGgo') || resource.data.length < 32)
    return;
  const header = new DataView(Uint8Array.from(atob(resource.data.slice(0, 32)), (c) => c.charCodeAt(0)).buffer);
  const w = header.getUint32(16);
  const h = header.getUint32(20);
  if (!w || !h || w * h < 256 * 1024) return;
  const dots = (mm: number) => Math.round((Math.round(mm * 1000) * dpi) / 25400);
  const width = dots(image.transform.width);
  const height = dots(image.transform.height);
  if (width < 1 || height < 1 || width * height >= w * h) return;
  if (image.fit !== 'contain' && !image.constraints?.some((item) => item.kind === 'aspect')) return { width, height };
  const scale = Math.min(width * h, height * w);
  return { width: Math.max(1, Math.floor(scale / h)), height: Math.max(1, Math.floor(scale / w)) };
}

/** Render the static PNG once with the same decoder, sampling and threshold as the original label. */
async function prepareLogos(sdk: Renderer, doc: LabelDocument) {
  const replacements = new Map<string, Resource>();
  const images = doc.elements.filter((element) => element.type === 'image');
  // Error diffusion depends on neighbouring artwork and Bayer depends on placement.
  if (!images.every((image) => image.dither?.algorithm === 'threshold' && image.dither.threshold === 128))
    return replacements;
  for (const image of images) {
    if (!image.visible || image.crop || image.invert || image.groupId || image.transform.rotation) continue;
    if (image.transform.width > doc.media.width || image.transform.height > doc.media.height) continue;
    if (images.some((other) => other !== image && other.resourceId === image.resourceId)) continue;
    const resource = doc.resources.find((entry) => entry.id === image.resourceId);
    if (!resource) continue;
    const size = logoSize(image, resource, doc.media.dpi);
    if (!size) continue;
    const pitch = 25.4 / doc.media.dpi;
    const width = size.width * pitch;
    const height = size.height * pitch;
    // The SDK rounds the centre to a whole dot, including on odd-sized rasters.
    const x = (-(size.width % 2) * pitch) / 2;
    const y = (-(size.height % 2) * pitch) / 2;
    const logo = defaultDocument();
    Object.assign(logo.media, { width, height, dpi: doc.media.dpi, printableBounds: { x: 0, y: 0, width, height } });
    logo.resources = [resource];
    logo.elements = [
      { ...image, constraints: undefined, fit: 'stretch', transform: { x, y, width, height, rotation: 0 } },
    ];
    const png = await sdk.exportPng(logo);
    replacements.set(resource.id, await pngResource(png, resource.id, resource.name));
  }
  return replacements;
}

/** One renderer per review. Neither the artwork nor the resolved rows go into browser storage. */
export function sheetRenderer(sdk: Renderer, rowCount: number) {
  let logos: Promise<Map<string, Resource>> | undefined;
  return async (doc: LabelDocument) => {
    if (rowCount > 1) {
      const cached = await (logos ??= prepareLogos(sdk, doc));
      if (cached.size)
        doc = { ...doc, resources: doc.resources.map((resource) => cached.get(resource.id) ?? resource) };
    }
    if (doc.media.shape === 'continuous') {
      const fit = continuousSettings(doc).lengthMode === 'fit-content';
      doc = resolveContinuousDocument(doc, fit ? await sdk.measure?.(doc) : undefined).document;
    }
    const png = await sdk.exportPng(doc);
    // Plan from the very same monochrome pixels we display. The SDK still handles
    // print-head alignment, rotation, copies and the selected transport's pacing.
    const [raster, document] = await Promise.all([decodePng(png), imageDocument(png, doc.title, doc.media)]);
    return { raster, document };
  };
}
