import { describe, expect, it } from 'vitest';
import { booleanElements } from '../src/lib/boolean-operations.js';
import { defaultDocument, type LabelElement, type ShapeElement } from '../src/lib/model.js';

const rectangle = (id: string, x: number, y: number, width: number, height: number): ShapeElement & { type: 'rectangle' } => ({
  id,
  name: id,
  type: 'rectangle',
  transform: { x, y, width, height, rotation: 0 },
  zIndex: Number(id === 'b'),
  visible: true,
  locked: false,
  strokeWidth: 0.3,
  filled: true,
});

describe('boolean shape operations', () => {
  it('keeps union geometry editable as a compound path', () => {
    const document = defaultDocument();
    document.elements = [rectangle('a', 1, 1, 10, 10), rectangle('b', 8, 4, 10, 8)];
    const result = booleanElements(['a', 'b'], 'union').apply(document);
    expect(result.elements).toHaveLength(1);
    expect(result.elements[0]).toMatchObject({ type: 'path', fillRule: 'nonzero' });
    expect((result.elements[0] as Extract<LabelElement, { type: 'path' }>).commands).toHaveLength(10);
  });

  it('creates an even-odd hole for subtraction', () => {
    const document = defaultDocument();
    document.elements = [rectangle('a', 1, 1, 20, 20), rectangle('b', 5, 5, 4, 4)];
    const result = booleanElements(['a', 'b'], 'subtract').apply(document);
    expect(result.elements[0]).toMatchObject({ type: 'path', fillRule: 'evenodd' });
  });

  it('rejects unsupported operands clearly', () => {
    const document = defaultDocument();
    document.elements = [rectangle('a', 1, 1, 10, 10), { ...rectangle('b', 2, 2, 3, 3), type: 'ellipse' }];
    expect(() => booleanElements(['a', 'b'], 'intersect').apply(document)).toThrow('two rectangles');
  });
});
