// SPDX-License-Identifier: AGPL-3.0-or-later
import { ditherSetting, gradientSetting, patternSetting, textFontId } from '../editor-metadata.js';
import { uuid, type Id, type LabelDocument, type LabelElement, type PathElement, type TemplateData } from '../model.js';

function pick<T extends object, K extends keyof T>(source: T, ...keys: K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) if (Object.hasOwn(source, key)) result[key] = source[key];
  return result;
}

function pathGenerator(generator: PathElement['generator']) {
  switch (generator?.kind) {
    case 'spiral':
      return pick(generator, 'kind', 'turns', 'divergence', 'innerRadius', 'reverse');
    case 'box3d':
      return pick(
        generator,
        'kind',
        'perspective',
        'vanishingX',
        'vanishingY',
        'depth',
        'secondVanishingX',
        'secondVanishingY',
        'faceFills',
      );
    case 'dipPen':
      return pick(
        generator,
        'kind',
        'widthMm',
        'thinning',
        'angle',
        'mass',
        'fixation',
        'pressureSensitive',
        'minWidth',
        'maxWidth',
      );
  }
}

// Unlike native SDK elements, these editable fallbacks are stored as entire
// objects in the editor extension. A previous import may have added row caches.
function layoutElement(element: LabelElement): LabelElement {
  if (element.type !== 'path' && element.type !== 'star' && element.type !== 'polygon') return element;
  const common = {
    ...pick(
      element,
      'id',
      'name',
      'zIndex',
      'visible',
      'locked',
      'groupId',
      'opacity',
      'strokeWidth',
      'filled',
      'fillColor',
      'strokeColor',
      'strokeDash',
      'strokeCap',
      'strokeJoin',
    ),
    transform: pick(element.transform, 'x', 'y', 'width', 'height', 'rotation'),
    constraints: element.constraints?.map((constraint) => pick(constraint, 'kind', 'value')),
    fillGradient: gradientSetting(element.fillGradient),
    fillPattern: patternSetting(element.fillPattern),
  };
  if (element.type === 'path')
    return {
      ...common,
      ...pick(element, 'type', 'fillRule', 'sourceText', 'sourceFontResourceId'),
      commands: element.commands.map((command) => ({ kind: command.kind, values: command.values }) as typeof command),
      generator: pathGenerator(element.generator),
    };
  return {
    ...common,
    ...pick(element, 'type', 'cornerRadius', 'sides', 'innerRadius', 'rounded', 'randomAmount', 'randomSeed'),
  };
}

/** Rebuild the layout's data definition without copying imported row caches or extra metadata. */
function emptyTemplate({ fields, fieldLabels, quantityField, derived }: TemplateData): TemplateData {
  const names = new Set([...fields, ...(derived ?? []).map((field) => field.name)]);
  return {
    fields: [...fields],
    ...(quantityField && { quantityField }),
    ...(fieldLabels && {
      fieldLabels: Object.fromEntries(Object.entries(fieldLabels).filter(([name]) => names.has(name))),
    }),
    ...(derived && { derived: derived.map(({ name, expression }) => ({ name, expression })) }),
    records: [],
    currentRecord: 0,
  };
}

/** Templates include only artwork and faces still referenced by the layout, including hidden layers. */
export function emptyLayout(document: LabelDocument): LabelDocument {
  const used = new Set<Id>();
  for (const element of document.elements) {
    if (element.type === 'image' || element.type === 'svg') used.add(element.resourceId);
    if (element.type === 'path' && element.sourceFontResourceId) used.add(element.sourceFontResourceId);
    if (element.type === 'text') {
      const id = textFontId(document, element);
      if (id) used.add(id);
    }
  }
  // The SDK regenerates editor state and per-image settings from the elements.
  // Only these global rendering hints need to survive from imported extensions.
  const { extensions, template } = document;
  const legacy = extensions?.['makersbrain:legacy-v3'] as { dotsPerMm?: unknown } | undefined;
  const dotsPerMm = legacy?.dotsPerMm;
  const dither = ditherSetting(extensions?.['makersbrain.render:dither']);
  const rendering = {
    ...(typeof dotsPerMm === 'number' &&
      Number.isFinite(dotsPerMm) &&
      dotsPerMm > 0 && { 'makersbrain:legacy-v3': { dotsPerMm } }),
    ...(dither && { 'makersbrain.render:dither': dither }),
  };
  return {
    ...pick(document, 'version', 'title', 'media', 'coordinateSystem', 'createdAt', 'modifiedAt'),
    id: uuid(),
    elements: document.elements.map(layoutElement),
    resources: document.resources
      .filter(({ id }) => used.has(id))
      .map((resource) => pick(resource, 'id', 'name', 'mimeType', 'sha256', 'data')),
    fonts: document.fonts
      .filter(({ id }) => used.has(id))
      .map((font) => pick(font, 'id', 'name', 'mimeType', 'sha256', 'data', 'family', 'weight', 'style')),
    ...(template && { template: emptyTemplate(template) }),
    ...(Object.keys(rendering).length && { extensions: rendering }),
  };
}
