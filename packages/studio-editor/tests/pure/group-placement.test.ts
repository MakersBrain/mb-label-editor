// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { moveToGroup, removeElements, ungroup } from '../../src/core/commands.js';
import { defaultDocument, type LabelElement } from '../../src/model/model.js';
import { elementRootBounds } from '../../src/core/geometry/zones.js';

function fixture() {
  const doc = defaultDocument();
  doc.media.zones = [
    { id: 'left', name: 'Left', x: 5, y: 3, width: 20, height: 15 },
    { id: 'right', name: 'Right', x: 25, y: 8, width: 20, height: 15 },
  ];
  const base = (id: string) => ({
    id,
    name: id,
    transform: { x: 1, y: 2, width: 5, height: 5, rotation: 0 },
    zIndex: 0,
    visible: true,
    locked: false,
  });
  doc.elements = [
    { ...base('outer'), type: 'group', childIds: ['inner'], constraints: [{ kind: 'zone', value: 'left' }] },
    { ...base('inner'), type: 'group', groupId: 'outer', childIds: ['a', 'b'] },
    { ...base('a'), type: 'rectangle', groupId: 'inner', strokeWidth: 0.2, filled: false },
    {
      ...base('b'),
      type: 'rectangle',
      groupId: 'inner',
      strokeWidth: 0.2,
      filled: false,
      constraints: [{ kind: 'zone', value: 'right' }],
    },
    { ...base('target'), type: 'group', childIds: [], constraints: [{ kind: 'zone', value: 'right' }] },
  ] as LabelElement[];
  return doc;
}

describe('group zone inheritance', () => {
  it.each(['target', undefined])('preserves a subtree when moving to %s', (target) => {
    const doc = fixture();
    const before = doc.elements.filter((item) => item.type !== 'group').map((item) => elementRootBounds(doc, item));
    const next = moveToGroup(['inner'], target).apply(doc);
    expect(next.elements.filter((item) => item.type !== 'group').map((item) => elementRootBounds(next, item))).toEqual(
      before,
    );
    expect(doc.elements.find((item) => item.id === 'inner')?.groupId).toBe('outer');
  });
  it.each(['ungroup', 'delete'])('preserves descendants when a zone-assigned parent is removed with %s', (action) => {
    const doc = fixture();
    const before = doc.elements.filter((item) => item.type !== 'group').map((item) => elementRootBounds(doc, item));
    const next = (action === 'ungroup' ? ungroup('outer') : removeElements(['outer'])).apply(doc);
    expect(next.elements.filter((item) => item.type !== 'group').map((item) => elementRootBounds(next, item))).toEqual(
      before,
    );
  });
});
