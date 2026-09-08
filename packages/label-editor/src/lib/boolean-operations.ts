// SPDX-License-Identifier: AGPL-3.0-or-later
import { changed, type CreatedElementCommand } from './commands.js';
import { uuid, type Bounds, type LabelDocument, type LabelElement, type PathCommand, type ShapeElement } from './model.js';
import { elementRootBounds } from './zones.js';

export type BooleanOperation = 'union' | 'subtract' | 'intersect';

/** Boolean operations for axis-aligned rectangles, retained as editable path geometry. */
export function booleanElements(ids: Iterable<string>, operation: BooleanOperation): CreatedElementCommand {
  const selected = [...new Set(ids)];
  if (selected.length !== 2) throw new Error('Boolean operations require exactly two elements.');
  const createdId = uuid();
  return {
    label: `${operation[0].toUpperCase()}${operation.slice(1)} shapes`,
    createdId,
    apply: (document: LabelDocument) =>
      changed(document, (copy) => {
        const elements = selected.map((id) => copy.elements.find((item) => item.id === id));
        if (elements.some((item) => !item || item.type !== 'rectangle'))
          throw new Error('Boolean operations currently support two rectangles only.');
        const [first, second] = elements as [(ShapeElement & { type: 'rectangle' }), (ShapeElement & { type: 'rectangle' })];
        if (first.groupId || second.groupId) throw new Error('Ungroup shapes before using a boolean operation.');
        const a = elementRootBounds(copy, first);
        const b = elementRootBounds(copy, second);
        const bounds = operation === 'union' ? unionBounds(a, b) : operation === 'intersect' ? intersectionBounds(a, b) : a;
        if (!bounds || bounds.width <= 0 || bounds.height <= 0) throw new Error('Boolean operation has no visible area.');
        if (operation === 'subtract' && !contains(a, b)) throw new Error('Subtract requires the second rectangle to be inside the first.');
        const commands = operation === 'union'
          ? [...rectCommands(a, bounds), ...rectCommands(b, bounds)]
          : operation === 'subtract'
            ? [...rectCommands(a, bounds), ...rectCommands(b, bounds)]
            : rectCommands(bounds, bounds);
        copy.elements = copy.elements.filter((item) => !selected.includes(item.id));
        copy.elements.push({
          id: createdId,
          name: `${operation[0].toUpperCase()}${operation.slice(1)} path`,
          type: 'path',
          commands,
          strokeWidth: first.strokeWidth,
          filled: true,
          fillRule: operation === 'subtract' ? 'evenodd' : 'nonzero',
          transform: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, rotation: 0 },
          zIndex: Math.max(first.zIndex, second.zIndex),
          visible: first.visible && second.visible,
          locked: false,
        });
      }),
  };
}

function unionBounds(a: Bounds, b: Bounds): Bounds {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}
function intersectionBounds(a: Bounds, b: Bounds): Bounds | undefined {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}
function contains(outer: Bounds, inner: Bounds): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}
function rectCommands(rect: Bounds, container: Bounds): PathCommand[] {
  const point = (x: number, y: number): [number, number] => [(x - container.x) / container.width, (y - container.y) / container.height];
  const points = [point(rect.x, rect.y), point(rect.x + rect.width, rect.y), point(rect.x + rect.width, rect.y + rect.height), point(rect.x, rect.y + rect.height)];
  return points.map((values, index) => ({ kind: index ? 'L' : 'M', values }) as PathCommand).concat([{ kind: 'Z', values: [] }]);
}
