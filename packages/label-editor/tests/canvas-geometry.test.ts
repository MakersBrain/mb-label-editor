// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import {
  CANVAS_PX_PER_MM,
  drawnPlacement,
  pointerDelta,
  pointerRotation,
  resizedBounds,
} from '../src/lib/canvas-geometry.js';

it('preserves the opposite resize edge and centers aspect-constrained side handles', () => {
  const bounds = { x: 10, y: 20, width: 10, height: 5 };
  expect(resizedBounds(bounds, { x: 2, y: 0 }, true, 'e')).toEqual({ x: 10, y: 19.5, width: 12, height: 6 });
  expect(resizedBounds(bounds, { x: 0, y: -2 }, true, 'n')).toEqual({ x: 8, y: 18, width: 14, height: 7 });
  expect(resizedBounds(bounds, { x: 2, y: 3 }, true, 'se')).toEqual({ x: 10, y: 20, width: 16, height: 8 });
  expect(resizedBounds(bounds, { x: 2, y: 0 }, true, 'e', true)).toEqual({ x: 8, y: 19, width: 14, height: 7 });
  expect(resizedBounds(bounds, { x: 100, y: 100 }, false, 'nw')).toEqual({ x: 19.9, y: 24.9, width: 0.1, height: 0.1 });
});

it('keeps click placement, drag minimum size, and tenth-millimetre rounding', () => {
  expect(drawnPlacement({ x: 1.23, y: 2.27 }, { x: 1.6, y: 2.4 })).toEqual({ at: { x: 1.2, y: 2.3 } });
  expect(drawnPlacement({ x: 4.26, y: 3.27 }, { x: 2.12, y: 3.3 })).toEqual({
    at: { x: 2.1, y: 3.3 },
    size: { width: 2.1, height: 0.5 },
  });
});

it('converts pointer deltas at the current zoom and snaps rotations to fifteen degrees', () => {
  expect(pointerDelta({ x: 4, y: 5 }, { x: 4 + CANVAS_PX_PER_MM * 6, y: 5 - CANVAS_PX_PER_MM * 4 }, 2)).toEqual({
    x: 3,
    y: -2,
  });
  expect(pointerRotation({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, false)).toBe(90);
  expect(pointerRotation({ x: 10, y: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, true)).toBe(90);
});
