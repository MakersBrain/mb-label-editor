// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ShapeElement } from '../../model/model.js';

export function shapeVertices(
  element: Pick<ShapeElement, 'type' | 'sides' | 'innerRadius' | 'rounded' | 'randomAmount' | 'randomSeed'>,
): [number, number][] {
  const sides =
    element.type === 'triangle'
      ? 3
      : Math.max(3, Math.min(24, Math.round(element.sides ?? (element.type === 'star' ? 5 : 6))));
  const count = element.type === 'star' ? sides * 2 : sides;
  const rounded = Math.max(0, Math.min(0.45, element.rounded ?? 0));
  const random = Math.max(0, Math.min(0.45, element.randomAmount ?? 0));
  let seed = (element.randomSeed ?? 1) >>> 0;
  const next = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const points: [number, number][] = [];
  for (let index = 0; index < count; index += 1) {
    const baseRadius =
      element.type === 'star' && index % 2 ? Math.max(0.1, Math.min(0.9, element.innerRadius ?? 0.45)) : 1;
    const radius = baseRadius * (1 - random + next() * random * 2);
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
    const vertex: [number, number] = [0.5 + Math.cos(angle) * radius * 0.5, 0.5 + Math.sin(angle) * radius * 0.5];
    if (!rounded) points.push(vertex);
    else {
      const previousAngle = angle - (Math.PI * 2) / count;
      const nextAngle = angle + (Math.PI * 2) / count;
      const beforeRadius = radius * (1 - rounded);
      points.push([
        0.5 + Math.cos(previousAngle) * beforeRadius * 0.5,
        0.5 + Math.sin(previousAngle) * beforeRadius * 0.5,
      ]);
      points.push(vertex);
      points.push([0.5 + Math.cos(nextAngle) * beforeRadius * 0.5, 0.5 + Math.sin(nextAngle) * beforeRadius * 0.5]);
    }
  }
  return points;
}

/** Shared SVG path geometry for polygon/star rendering, including true quadratic rounded corners. */
export function shapePathData(
  element: Pick<ShapeElement, 'type' | 'sides' | 'innerRadius' | 'rounded' | 'randomAmount' | 'randomSeed'>,
  width = 1,
  height = 1,
): string {
  const points = shapeVertices(element);
  if (!points.length) return '';
  const rounded = Math.max(0, Math.min(0.45, element.rounded ?? 0));
  const point = (value: [number, number]) => `${value[0] * width} ${value[1] * height}`;
  if (!rounded || points.length % 3 !== 0)
    return `M ${point(points[0])} ${points
      .slice(1)
      .map((item) => `L ${point(item)}`)
      .join(' ')} Z`;
  const commands: string[] = [];
  for (let index = 0; index < points.length; index += 3) {
    const before = points[index],
      corner = points[index + 1],
      after = points[index + 2];
    if (index === 0) commands.push(`M ${point(before)}`);
    commands.push(`Q ${point(corner)} ${point(after)}`);
    const nextBefore = points[(index + 3) % points.length];
    if (nextBefore) commands.push(`L ${point(nextBefore)}`);
  }
  return `${commands.join(' ')} Z`;
}
