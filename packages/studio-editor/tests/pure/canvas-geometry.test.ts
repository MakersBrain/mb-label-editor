// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import {
  CANVAS_PX_PER_MM,
  drawnEllipsePlacement,
  drawnLinePlacement,
  drawnPathPlacement,
  drawnRadialPlacement,
  drawnPlacement,
  hitTestElement,
  spiralPathCommands,
  box3dPathCommands,
  dipPenPathCommands,
  pressureOutlineCommands,
  pointerDelta,
  pointerRotation,
  resizedBounds,
} from '../../src/core/geometry/canvas-geometry.js';
import { shapePathData, shapeVertices } from '../../src/core/geometry/shape-geometry.js';

const base = { id: 'x', name: 'x', zIndex: 0, visible: true, locked: false } as const;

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

it('draws lines from endpoints and ellipses from their centre', () => {
  expect(drawnLinePlacement({ x: 2, y: 3 }, { x: 5, y: 7 })).toMatchObject({
    at: { x: 1, y: 4.8 },
    size: { width: 5, height: 0.5 },
    rotation: expect.closeTo(53.13, 1),
  });
  expect(drawnEllipsePlacement({ x: 10, y: 10 }, { x: 13, y: 12 })).toEqual({
    at: { x: 7, y: 8 },
    size: { width: 6, height: 4 },
  });
  const path = drawnPathPlacement({ x: 8, y: 4 }, { x: 2, y: 4.1 });
  expect(path).toMatchObject({
    at: { x: 2, y: 4 },
    size: { width: 6, height: 0.5 },
  });
  expect(path.commands.map(({ kind }) => kind)).toEqual(['M', 'C']);
  expect(drawnRadialPlacement({ x: 10, y: 10 }, { x: 13, y: 10 })).toMatchObject({
    at: { x: 7, y: 7 },
    size: { width: 6, height: 6 },
    rotation: 90,
  });
});

it('hit-tests strokes instead of the rectangular bounds, including rotation', () => {
  const line = {
    ...base,
    type: 'line' as const,
    transform: { x: 10, y: 10, width: 10, height: 0.5, rotation: 45 },
    strokeWidth: 0.3,
    filled: false,
  };
  expect(hitTestElement(line, { x: 15, y: 10.25 }, 0.4)).toBe(true);
  expect(hitTestElement(line, { x: 15, y: 8 }, 0.4)).toBe(false);
  const path = {
    ...base,
    type: 'path' as const,
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    strokeWidth: 0.2,
    filled: false,
    commands: [
      { kind: 'M' as const, values: [0, 0] as [number, number] },
      { kind: 'C' as const, values: [0.25, 0, 0.75, 1, 1, 1] as [number, number, number, number, number, number] },
    ],
  };
  expect(hitTestElement(path, { x: 5, y: 5 }, 0.5)).toBe(true);
  expect(hitTestElement(path, { x: 5, y: 0 }, 0.2)).toBe(false);
});

it('generates bounded spiral commands with stable parameter effects', () => {
  const defaultSpiral = spiralPathCommands();
  const tighter = spiralPathCommands(5, 2, 0.2, true);
  expect(defaultSpiral[0]).toMatchObject({ kind: 'M', values: [0.5, 0.5] });
  expect(defaultSpiral.length).toBeGreaterThan(100);
  expect(tighter.length).toBeGreaterThan(defaultSpiral.length);
  expect(tighter.at(-1)?.kind).toBe('L');
  for (const command of tighter)
    for (const value of command.values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
});

it('keeps randomized and rounded polygon vertices deterministic', () => {
  const shape = { type: 'star' as const, sides: 5, innerRadius: 0.4, rounded: 0.2, randomAmount: 0.25, randomSeed: 17 };
  expect(shapeVertices(shape)).toEqual(shapeVertices(shape));
  expect(shapeVertices({ ...shape, randomSeed: 18 })).not.toEqual(shapeVertices(shape));
  expect(shapeVertices(shape).length).toBe(30);
});

it('renders rounded polygon corners as quadratic path geometry', () => {
  const path = shapePathData({ type: 'polygon', sides: 6, rounded: 0.2, randomAmount: 0, randomSeed: 1 });
  expect(path).toContain('Q ');
  expect(path).toMatch(/Z$/);
});

it('generates a connected one-point box with shared perspective vertices', () => {
  const commands = box3dPathCommands();
  expect(commands.filter((command) => command.kind === 'M')).toHaveLength(3);
  expect(commands.filter((command) => command.kind === 'Z')).toHaveLength(1);
  const shared = commands.filter(
    (command) =>
      command.kind !== 'Z' && Math.abs(command.values[0] - 0.5) < 1e-9 && Math.abs(command.values[1] - 0.05) < 1e-9,
  );
  expect(shared.length).toBeGreaterThan(1);
});

it('generates a distinct two-point box from two vanishing points', () => {
  const one = box3dPathCommands();
  const two = box3dPathCommands(-0.5, 0.5, 0.8, 'two-point', 1.5, 0.5);
  expect(two).not.toEqual(one);
  expect(two.filter((command) => command.kind === 'M')).toHaveLength(4);
});

it('changes dip-pen outline width with thinning while remaining closed', () => {
  const light = dipPenPathCommands(10);
  const heavy = dipPenPathCommands(80);
  expect(light.at(-1)?.kind).toBe('Z');
  expect(heavy).not.toEqual(light);
  expect((heavy[1].values as number[])[1]).toBeLessThan((light[1].values as number[])[1]);
});

it('applies dip-pen angle, mass, and fixation to the outline', () => {
  const baseline = dipPenPathCommands(10, 30, 2, -90);
  expect(dipPenPathCommands(10, 70, 2, -90)).not.toEqual(baseline);
  expect(dipPenPathCommands(10, 30, 6, -90)).not.toEqual(baseline);
  expect(dipPenPathCommands(10, 30, 2, 45)).not.toEqual(baseline);
  expect(dipPenPathCommands(10, 30, 2, -90, true, 0.5, 4)).not.toEqual(baseline);
});

it('produces finite pressure outlines with a constant mouse fallback', () => {
  const outline = pressureOutlineCommands(
    [
      { x: 0, y: 0, pressure: 0 },
      { x: 10, y: 0, pressure: 1 },
      { x: 20, y: 0 },
    ],
    20,
    20,
    0.5,
    2,
  );
  expect(outline.at(-1)?.kind).toBe('Z');
  for (const command of outline) for (const value of command.values) expect(Number.isFinite(value)).toBe(true);
});
