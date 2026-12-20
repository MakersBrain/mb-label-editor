// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Stand-in asset sources for browser tests, loaded only in test mode when `mb-studio:test-asset-sources` is set.
 * This browser, the MakersBrain library and a disconnected My Drive each hold an item with the id `logo`; an
 * external catalog always fails. Replace with the real adapters once roadmap step 1 lands.
 */
import {
  assetKey,
  createAssetRegistry,
  createMemoryAssetSource,
  defaultDocument,
  importFont,
  uuid,
  type AssetContent,
  type LabelDocument,
  type MemoryAssetEntry,
  type Resource,
} from '@makersbrain/studio-editor';

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((v) => v.toString(16).padStart(2, '0')).join('');

async function svgResource(name: string, svg: string): Promise<Resource> {
  const bytes = new TextEncoder().encode(svg);
  return {
    id: uuid(),
    name,
    mimeType: 'image/svg+xml',
    sha256: hex(await crypto.subtle.digest('SHA-256', bytes)),
    data: btoa(svg),
  };
}

const shape = (fill: string, body: string, width = 40, height = 20) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><g fill="${fill}">${body}</g></svg>`;

function graphic(source: string, account: string, id: string, title: string, svg: string): MemoryAssetEntry {
  return {
    item: {
      key: assetKey(source, account, id),
      kind: 'graphic',
      title,
      detail: 'SVG',
      previewUrl: `data:image/svg+xml;base64,${btoa(svg)}`,
      offline: source === 'browser',
    },
    content: async (): Promise<AssetContent> => ({ kind: 'graphic', resource: await svgResource(`${title}.svg`, svg) }),
  };
}

function font(source: string, id: string, family: string, file: string): MemoryAssetEntry {
  return {
    item: { key: assetKey(source, '', id), kind: 'font', title: family, detail: 'Regular', offline: true },
    content: async (): Promise<AssetContent> => {
      const response = await fetch(new URL(`../../../../packages/studio-editor/assets/fonts/${file}`, import.meta.url));
      const blob = await response.blob();
      const face = await importFont(new File([blob], file, { type: 'font/ttf' }), {
        family,
        weight: 400,
        style: 'normal',
      });
      return { kind: 'font', family, resources: [face] };
    },
  };
}

function template(source: string, id: string, title: string, width: number, height: number): MemoryAssetEntry {
  const document: LabelDocument = defaultDocument();
  document.title = title;
  document.media = {
    ...document.media,
    width,
    height,
    orientation: width < height ? 'portrait' : 'landscape',
    printableBounds: { x: 0, y: 0, width, height },
    safeArea: { x: 0, y: 0, width, height },
  };
  document.elements = [
    {
      id: uuid(),
      type: 'text',
      name: 'Heading',
      text: title,
      fontFamily: 'sans-serif',
      fontSize: 4,
      fontWeight: 700,
      horizontalAlign: 'left',
      verticalAlign: 'top',
      overflow: 'word-wrap',
      transform: { x: 3, y: 3, width: width - 6, height: 7, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
    },
  ];
  return {
    item: { key: assetKey(source, '', id), kind: 'template', title, detail: `${width} × ${height} mm`, offline: true },
    content: { kind: 'template', document },
  };
}

export function createFakeAssetRegistry() {
  const browser = createMemoryAssetSource({
    id: 'browser',
    kind: 'browser',
    label: 'This browser',
    actions: ['search', 'insert', 'delete'],
    entries: [
      graphic('browser', '', 'logo', 'Workshop logo', shape('#1d4ed8', '<rect width="40" height="20" rx="4"/>')),
      graphic('browser', '', 'stamp', 'Round stamp', shape('#15803d', '<circle cx="10" cy="10" r="9"/>', 20, 20)),
      font('browser', 'display', 'Oswald', 'oswald-400.ttf'),
      template('browser', 'price-tag', 'Price tag', 50, 30),
    ],
  });
  const library = createMemoryAssetSource({
    id: 'library',
    kind: 'library',
    label: 'MakersBrain library',
    delay: 120,
    actions: ['search', 'insert', 'save-offline'],
    entries: [
      graphic('library', '', 'logo', 'MakersBrain logo', shape('#b45309', '<polygon points="0,20 20,0 40,20"/>')),
      ...Array.from({ length: 26 }, (_, index) =>
        graphic(
          'library',
          '',
          `shape-${index + 1}`,
          `Shape ${index + 1}`,
          shape('#334155', `<rect x="${index % 10}" width="20" height="20"/>`),
        ),
      ),
      font('library', 'lato', 'Lato', 'lato-400.ttf'),
      template('library', 'shipping', 'Shipping label', 100, 150),
    ],
  });
  const drive = createMemoryAssetSource({
    id: 'drive',
    kind: 'drive',
    label: 'My Drive (sam@example.test)',
    account: 'sam@example.test',
    connected: false,
    connectable: true,
    actions: ['search', 'insert', 'save-offline'],
    entries: [
      graphic(
        'drive',
        'sam@example.test',
        'logo',
        'Drive logo',
        shape('#7c3aed', '<ellipse cx="20" cy="10" rx="19" ry="9"/>'),
      ),
    ],
  });
  const icons = createMemoryAssetSource({
    id: 'icons',
    kind: 'external',
    label: 'Open icon set',
    fail: 'The catalog did not answer.',
    entries: [graphic('icons', '', 'logo', 'Icon logo', shape('#000000', '<rect width="40" height="20"/>'))],
  });
  return createAssetRegistry([browser, library, drive, icons]);
}
