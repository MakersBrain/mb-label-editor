// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import { defaultDocument } from '../src/lib/model.js';
import { fromSdkDocument, toSdkDocument } from '../src/lib/sdk-document.js';

it('lowers editable star shapes to hashed SVG resources and restores them', () => {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'star',
      name: 'Star',
      type: 'star',
      transform: { x: 2, y: 3, width: 12, height: 10, rotation: 7 },
      zIndex: 0,
      visible: true,
      locked: false,
      strokeWidth: 0.3,
      filled: true,
      fillColor: 'black',
      sides: 7,
      innerRadius: 0.35,
    },
  ];

  const sdk = toSdkDocument(document);
  expect(sdk.elements[0]).toMatchObject({ type: 'svg', resource: 'thermal-svg-star' });
  expect(sdk.resources).toHaveLength(1);
  expect(sdk.resources[0]).toMatchObject({ mediaType: 'image/svg+xml' });
  expect(sdk.resources[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(atob(sdk.resources[0].dataBase64)).toContain('<polygon');

  expect(fromSdkDocument(sdk).elements[0]).toMatchObject({ type: 'star', sides: 7, innerRadius: 0.35 });
});
