// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Bounds,
  ElementBase,
  Id,
  LabelDocument,
  LabelElement,
  PathCommand,
  Point,
  Transform,
} from '../model/model.js';
import { documentsEqual, indexDocument, invalidateDocumentIndex, isEffectivelyLocked, uuid } from '../model/model.js';
import { elementRootBounds, elementRootOffset } from './geometry/zones.js';
import {
  breakPathAt,
  closePathSubpaths,
  joinPathSubpaths,
  offsetPath,
  openPathSubpaths,
  rebasePathCommands,
  reversePath,
  setPathNodeKind,
  setPathSegmentKind,
  simplifyPath,
} from './geometry/path-operations.js';
import { withText } from './text/text-runs.js';
import { box3dPathCommands, dipPenPathCommands, spiralPathCommands } from './geometry/canvas-geometry.js';

export interface Command {
  readonly label: string;
  /** Consecutive commands with the same key form one user-visible undo step. */
  readonly coalesceKey?: string;
  apply(document: LabelDocument): LabelDocument;
}
export interface CreatedElementCommand extends Command {
  /** Stable identity allocated when the command is created, for post-command selection. */
  readonly createdId: Id;
}
/**
 * Applies a mutation to a copy of the document. Elements and media are cloned;
 * resources, fonts, template and extensions are shared by reference and must
 * be replaced wholesale by the commands that change them, so undo entries do
 * not duplicate embedded images and fonts. Returns the original document when
 * nothing changed so history can skip the command.
 */
export const changed = (document: LabelDocument, mutate: (copy: LabelDocument) => void): LabelDocument => {
  const copy: LabelDocument = {
    ...document,
    media: structuredClone(document.media),
    elements: structuredClone(document.elements),
  };
  mutate(copy);
  invalidateDocumentIndex(copy);
  fitGroupsToChildren(copy);
  if (documentsEqual(document, copy)) return document;
  copy.modifiedAt = new Date().toISOString();
  return copy;
};
/** Group bounds are derived state: refit every group to its children after each command, innermost groups first. */
function fitGroupsToChildren(document: LabelDocument): void {
  const { byId } = indexDocument(document);
  const depth = (element: LabelElement): number => {
    let level = 0;
    let current = element;
    while (current.groupId) {
      const parent = byId.get(current.groupId);
      if (!parent) break;
      level++;
      current = parent;
    }
    return level;
  };
  const groups = document.elements
    .filter((element) => element.type === 'group')
    .map((group) => ({ group, depth: depth(group) }))
    .sort((a, b) => b.depth - a.depth);
  for (const { group } of groups) {
    const children = group.childIds.flatMap((id) => {
      const child = byId.get(id);
      return child ? [child] : [];
    });
    if (!children.length) {
      group.transform = { ...group.transform, width: 0, height: 0 };
      continue;
    }
    const bounds = children.map((item) => elementRootBounds(document, item));
    const x = Math.min(...bounds.map((item) => item.x));
    const y = Math.min(...bounds.map((item) => item.y));
    const right = Math.max(...bounds.map((item) => item.x + item.width));
    const bottom = Math.max(...bounds.map((item) => item.y + item.height));
    const offset = elementRootOffset(document, group);
    group.transform = { ...group.transform, x: x - offset.x, y: y - offset.y, width: right - x, height: bottom - y };
  }
}
const elementById = (doc: LabelDocument, id: Id): LabelElement => {
  const item = indexDocument(doc).byId.get(id);
  if (!item) throw new Error(`Unknown element ${id}`);
  return item;
};

/** Checks the bidirectional group links relied on by editor commands. */
export function assertGroupInvariants(document: LabelDocument): void {
  const elements = new Map(document.elements.map((element) => [element.id, element]));
  const groups = new Map(
    document.elements.filter((element) => element.type === 'group').map((group) => [group.id, group]),
  );
  for (const element of document.elements) {
    if (!element.groupId) continue;
    const parent = groups.get(element.groupId);
    if (!parent) throw new Error(`Element ${element.id} references missing group ${element.groupId}`);
    if (!parent.childIds.includes(element.id))
      throw new Error(`Group ${parent.id} does not contain child ${element.id}`);
  }
  for (const group of groups.values()) {
    const children = new Set<Id>();
    for (const childId of group.childIds) {
      if (childId === group.id) throw new Error(`Group ${group.id} cannot contain itself`);
      if (children.has(childId)) throw new Error(`Group ${group.id} contains duplicate child ${childId}`);
      children.add(childId);
      const child = elements.get(childId);
      if (!child) throw new Error(`Group ${group.id} references missing child ${childId}`);
      if (child.groupId !== group.id) throw new Error(`Child ${childId} does not reference group ${group.id}`);
    }
  }
  const visiting = new Set<Id>();
  const visited = new Set<Id>();
  const visit = (group: Extract<LabelElement, { type: 'group' }>) => {
    if (visiting.has(group.id)) throw new Error(`Group cycle includes ${group.id}`);
    if (visited.has(group.id)) return;
    visiting.add(group.id);
    for (const childId of group.childIds) {
      const child = groups.get(childId);
      if (child) visit(child);
    }
    visiting.delete(group.id);
    visited.add(group.id);
  };
  for (const group of groups.values()) visit(group);
}

export const addElement = (element: LabelElement): Command => ({
  label: `Add ${element.type}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      copy.elements.push(structuredClone(element));
    }),
});
export const removeElements = (ids: Iterable<Id>): Command => {
  const selected = new Set(ids);
  return {
    label: 'Delete elements',
    apply: (doc) =>
      changed(doc, (copy) => {
        const placements = rootPlacements(copy);
        copy.elements = copy.elements.filter((element) => !selected.has(element.id));
        copy.elements.forEach((element) => {
          if (element.groupId && selected.has(element.groupId)) delete element.groupId;
          if (element.type === 'group') element.childIds = element.childIds.filter((id) => !selected.has(id));
        });
        restoreRootPlacements(copy, placements);
        assertGroupInvariants(copy);
      }),
  };
};
export const patchElement = (id: Id, patch: Partial<LabelElement>): Command => ({
  label: 'Edit element',
  coalesceKey: `edit:${id}:${Object.keys(patch).sort().join(',')}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      if (['id', 'type', 'groupId', 'childIds'].some((key) => Object.hasOwn(patch, key)))
        throw new Error('Element identity and group links require a dedicated command');
      const element = elementById(copy, id);
      // A new text without runs keeps the styles on what did not change, never stale runs.
      const text = 'text' in patch && !('runs' in patch) && element.type === 'text' && element.runs?.length;
      Object.assign(element, structuredClone(patch), text ? withText(element, String(patch.text)) : {});
      if (element.type === 'text' && !element.runs) delete element.runs;
    }),
});
export const joinLineElements = (ids: Iterable<Id>): Command => {
  const selected = [...new Set(ids)];
  return {
    label: 'Join lines into path',
    coalesceKey: `join-lines:${selected.sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const lines = copy.elements.filter(
          (element): element is LabelElement & { type: 'line' } =>
            selected.includes(element.id) && element.type === 'line',
        );
        if (lines.length < 2) return;
        const first = lines[0];
        const segments = lines.map((line) => {
          const root = elementRootBounds(copy, line);
          const radians = (line.transform.rotation * Math.PI) / 180;
          const center = { x: root.x + root.width / 2, y: root.y + root.height / 2 };
          return [
            {
              x: center.x - (Math.cos(radians) * line.transform.width) / 2,
              y: center.y - (Math.sin(radians) * line.transform.width) / 2,
            },
            {
              x: center.x + (Math.cos(radians) * line.transform.width) / 2,
              y: center.y + (Math.sin(radians) * line.transform.width) / 2,
            },
          ] as [Point, Point];
        });
        const ordered: [Point, Point][] = [segments.shift()!];
        while (segments.length) {
          const tail = ordered[ordered.length - 1][1];
          let best = 0;
          let reverse = false;
          let distance = Number.POSITIVE_INFINITY;
          segments.forEach((segment, index) => {
            const startDistance = Math.hypot(segment[0].x - tail.x, segment[0].y - tail.y);
            const endDistance = Math.hypot(segment[1].x - tail.x, segment[1].y - tail.y);
            if (startDistance < distance) {
              best = index;
              reverse = false;
              distance = startDistance;
            }
            if (endDistance < distance) {
              best = index;
              reverse = true;
              distance = endDistance;
            }
          });
          const next = segments.splice(best, 1)[0];
          ordered.push(reverse ? [next[1], next[0]] : next);
        }
        const points = ordered.flat();
        const x = Math.min(...points.map((point) => point.x));
        const y = Math.min(...points.map((point) => point.y));
        const right = Math.max(...points.map((point) => point.x));
        const bottom = Math.max(...points.map((point) => point.y));
        const normalized = (point: Point): [number, number] => [
          (point.x - x) / Math.max(0.1, right - x),
          (point.y - y) / Math.max(0.1, bottom - y),
        ];
        const path = {
          ...first,
          type: 'path' as const,
          transform: { x, y, width: Math.max(0.1, right - x), height: Math.max(0.1, bottom - y), rotation: 0 },
          commands: ordered.flatMap((segment, index) => [
            { kind: index === 0 ? ('M' as const) : ('L' as const), values: normalized(segment[0]) },
            { kind: 'L' as const, values: normalized(segment[1]) },
          ]),
          filled: false,
          strokeJoin: first.strokeJoin ?? 'round',
        };
        copy.elements = copy.elements.filter((element) => !selected.includes(element.id) || element.id === first.id);
        copy.elements[copy.elements.findIndex((element) => element.id === first.id)] = path;
      }),
  };
};

/** Joins compatible path elements into the first path, retaining one identity and connecting subpaths. */
export const joinPathElements = (ids: Iterable<Id>): Command => {
  const selected = [...new Set(ids)];
  return {
    label: 'Join paths',
    coalesceKey: `join-paths:${selected.sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const paths = copy.elements.filter(
          (item): item is Extract<LabelElement, { type: 'path' }> => selected.includes(item.id) && item.type === 'path',
        );
        if (paths.length < 2 || paths.some((path) => path.transform.rotation !== paths[0].transform.rotation)) return;
        const first = paths[0];
        const rotation = first.transform.rotation;
        const radians = (rotation * Math.PI) / 180;
        const worldPoint = (path: Extract<LabelElement, { type: 'path' }>, x: number, y: number): Point => {
          const local = { x: x * path.transform.width, y: y * path.transform.height };
          const center = { x: path.transform.width / 2, y: path.transform.height / 2 };
          const rotated = {
            x: center.x + Math.cos(radians) * (local.x - center.x) - Math.sin(radians) * (local.y - center.y),
            y: center.y + Math.sin(radians) * (local.x - center.x) + Math.cos(radians) * (local.y - center.y),
          };
          const offset = elementRootOffset(copy, path);
          return { x: path.transform.x + offset.x + rotated.x, y: path.transform.y + offset.y + rotated.y };
        };
        const parts = paths.map((path) =>
          path.commands.map((command) => {
            if (command.kind === 'Z') return { kind: 'Z' as const, values: [] as [] };
            const values: number[] = [];
            for (let index = 0; index < command.values.length; index += 2) {
              const point = worldPoint(path, command.values[index]!, command.values[index + 1]!);
              values.push(point.x, point.y);
            }
            return { kind: command.kind, values } as PathCommand;
          }),
        );
        const points = parts.flatMap((commands) =>
          commands.flatMap((command) => {
            const values = command.values;
            return Array.from({ length: values.length / 2 }, (_, index) => ({
              x: values[index * 2]!,
              y: values[index * 2 + 1]!,
            }));
          }),
        );
        if (!points.length) return;
        const left = Math.min(...points.map((point) => point.x)),
          top = Math.min(...points.map((point) => point.y));
        const width = Math.max(0.1, Math.max(...points.map((point) => point.x)) - left),
          height = Math.max(0.1, Math.max(...points.map((point) => point.y)) - top);
        const normalized = (value: number, minimum: number, extent: number) => (value - minimum) / extent;
        const commands: PathCommand[] = [];
        parts.forEach((part, partIndex) => {
          const transformed = part.map((command) => {
            if (command.kind === 'Z') return command;
            const values = command.values.map((value, index) =>
              normalized(value, index % 2 ? top : left, index % 2 ? height : width),
            );
            return { kind: command.kind, values } as PathCommand;
          });
          if (partIndex && commands.at(-1)?.kind !== 'Z') {
            const start = transformed.find((command) => command.kind === 'M');
            const previous = [...commands].reverse().find((command) => command.kind !== 'Z');
            if (start && previous) {
              const end =
                previous.kind === 'M' || previous.kind === 'L'
                  ? previous.values
                  : previous.kind === 'C'
                    ? previous.values.slice(-2)
                    : previous.values.slice(-2);
              commands.push({ kind: 'L', values: [start.values[0]!, start.values[1]!] });
              if (Math.hypot((end[0]! - start.values[0]!) * width, (end[1]! - start.values[1]!) * height) < 0.001)
                commands.pop();
            }
          }
          commands.push(...transformed);
        });
        first.commands = commands;
        first.transform = {
          ...first.transform,
          x: left - elementRootOffset(copy, first).x,
          y: top - elementRootOffset(copy, first).y,
          width,
          height,
          rotation: 0,
        };
        copy.elements = copy.elements.filter((element) => !selected.includes(element.id) || element.id === first.id);
      }),
  };
};
export const pathOperation = (
  id: Id,
  operation:
    | { kind: 'simplify'; toleranceMm: number }
    | { kind: 'offset' | 'inset'; distanceMm: number }
    | { kind: 'reverse' | 'join' | 'close' | 'open' }
    | { kind: 'corner' | 'smooth' | 'symmetric'; commandIndex: number }
    | { kind: 'line' | 'curve'; commandIndex: number }
    | { kind: 'break'; commandIndex: number },
): Command => ({
  label:
    operation.kind === 'simplify'
      ? 'Simplify path'
      : operation.kind === 'offset'
        ? 'Offset path'
        : operation.kind === 'inset'
          ? 'Inset path'
          : operation.kind === 'reverse'
            ? 'Reverse path'
            : operation.kind === 'join'
              ? 'Join path subpaths'
              : operation.kind === 'break'
                ? 'Break path'
                : `${operation.kind[0].toUpperCase()}${operation.kind.slice(1)} path node`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path') throw new Error('Path operations require a path element.');
      if (isEffectivelyLocked(copy, element)) return;
      const result =
        operation.kind === 'reverse'
          ? { commands: reversePath(element.commands) }
          : operation.kind === 'join'
            ? { commands: joinPathSubpaths(element.commands) }
            : operation.kind === 'close'
              ? { commands: closePathSubpaths(element.commands) }
              : operation.kind === 'open'
                ? { commands: openPathSubpaths(element.commands) }
                : operation.kind === 'break'
                  ? { commands: breakPathAt(element.commands, operation.commandIndex) }
                  : operation.kind === 'line' || operation.kind === 'curve'
                    ? { commands: setPathSegmentKind(element.commands, operation.commandIndex, operation.kind) }
                    : operation.kind === 'corner' || operation.kind === 'smooth' || operation.kind === 'symmetric'
                      ? { commands: setPathNodeKind(element.commands, operation.commandIndex, operation.kind) }
                      : operation.kind === 'simplify'
                        ? simplifyPath(
                            element.commands,
                            element.transform.width,
                            element.transform.height,
                            operation.toleranceMm,
                          )
                        : offsetPath(
                            element.commands,
                            element.transform,
                            (operation.kind === 'inset' ? -1 : 1) *
                              ('distanceMm' in operation ? operation.distanceMm : 0),
                          );
      element.commands = result.commands;
      if (result.bounds) element.transform = { ...element.transform, ...result.bounds };
    }),
});
export const insertPathNode = (id: Id, afterCommandIndex: number, point: Point): Command => ({
  label: 'Add path node',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path') throw new Error('Path nodes require a path element.');
      if (isEffectivelyLocked(copy, element)) return;
      const index = Math.max(0, Math.min(element.commands.length - 1, Math.round(afterCommandIndex)));
      const command = element.commands[index];
      if (!command || (command.kind !== 'M' && command.kind !== 'L' && command.kind !== 'C'))
        throw new Error('Add nodes requires a drawable segment.');
      if (command.kind === 'C') {
        const previous = [...element.commands]
          .slice(0, index)
          .reverse()
          .find((item) => item.kind === 'M' || item.kind === 'L' || item.kind === 'C');
        const p0 =
          previous?.kind === 'C'
            ? [previous.values[4], previous.values[5]]
            : previous?.kind === 'M' || previous?.kind === 'L'
              ? previous.values
              : [0, 0];
        const [x1, y1, x2, y2, x3, y3] = command.values;
        const q0 = [(p0[0] + x1) / 2, (p0[1] + y1) / 2];
        const q1 = [(x1 + x2) / 2, (y1 + y2) / 2];
        const q2 = [(x2 + x3) / 2, (y2 + y3) / 2];
        const r0 = [(q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2];
        const r1 = [(q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2];
        const mid = [(r0[0] + r1[0]) / 2, (r0[1] + r1[1]) / 2] as [number, number];
        element.commands.splice(
          index,
          1,
          { kind: 'C', values: [q0[0], q0[1], r0[0], r0[1], mid[0], mid[1]] },
          { kind: 'C', values: [r1[0], r1[1], q2[0], q2[1], x3, y3] },
        );
      } else {
        element.commands.splice(index + 1, 0, { kind: 'L', values: [point.x, point.y] });
      }
    }),
});
export const deletePathNode = (id: Id, commandIndex: number): Command => ({
  label: 'Delete path node',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path') throw new Error('Path nodes require a path element.');
      if (isEffectivelyLocked(copy, element)) return;
      const index = Math.round(commandIndex);
      const command = element.commands[index];
      if (!command || command.kind === 'M' || command.kind === 'Z')
        throw new Error('The start of a subpath cannot be deleted.');
      element.commands.splice(index, 1);
    }),
});
export const movePathNodes = (
  id: Id,
  nodes: { commandIndex: number; valueOffset: number }[],
  delta: Point,
): Command => ({
  label: 'Move path nodes',
  coalesceKey: `move-path-nodes:${id}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path' || isEffectivelyLocked(copy, element)) return;
      for (const node of nodes) {
        const command = element.commands[node.commandIndex];
        if (!command || command.kind === 'Z') continue;
        command.values[node.valueOffset] =
          (command.values[node.valueOffset] ?? 0) + delta.x / Math.max(0.1, element.transform.width);
        command.values[node.valueOffset + 1] =
          (command.values[node.valueOffset + 1] ?? 0) + delta.y / Math.max(0.1, element.transform.height);
      }
      const rebased = rebasePathCommands(element.commands, element.transform);
      element.commands = rebased.commands;
      element.transform = rebased.transform;
    }),
});
export const replaceElement = (id: Id, replacement: LabelElement): Command => ({
  label: 'Convert element',
  apply: (doc) =>
    changed(doc, (copy) => {
      const index = copy.elements.findIndex((element) => element.id === id);
      if (index < 0) throw new Error(`Unknown element ${id}`);
      copy.elements[index] = structuredClone(replacement);
    }),
});
export const regenerateGeneratedPath = (id: Id): Command => ({
  label: 'Regenerate generated path',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path' || !element.generator || isEffectivelyLocked(copy, element)) return;
      if (element.generator.kind === 'spiral')
        element.commands = spiralPathCommands(
          element.generator.turns,
          element.generator.divergence,
          element.generator.innerRadius,
          element.generator.reverse,
        );
      else if (element.generator.kind === 'box3d')
        element.commands = box3dPathCommands(
          element.generator.vanishingX,
          element.generator.vanishingY,
          element.generator.depth,
          element.generator.perspective,
          element.generator.secondVanishingX,
          element.generator.secondVanishingY,
        );
      else
        element.commands = dipPenPathCommands(
          element.generator.thinning,
          element.generator.angle,
          element.generator.mass,
          element.generator.fixation,
          element.generator.pressureSensitive,
          element.generator.minWidth,
          element.generator.maxWidth,
        );
    }),
});
export const updateGeneratedPath = (
  id: Id,
  generator: NonNullable<Extract<LabelElement, { type: 'path' }>['generator']>,
): Command => ({
  label: 'Update generated path settings',
  coalesceKey: `update-generated-path:${id}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type !== 'path' || isEffectivelyLocked(copy, element)) return;
      element.generator = structuredClone(generator);
      if (generator.kind === 'spiral')
        element.commands = spiralPathCommands(
          generator.turns,
          generator.divergence,
          generator.innerRadius,
          generator.reverse,
        );
      else if (generator.kind === 'box3d')
        element.commands = box3dPathCommands(
          generator.vanishingX,
          generator.vanishingY,
          generator.depth,
          generator.perspective,
          generator.secondVanishingX,
          generator.secondVanishingY,
        );
      else
        element.commands = dipPenPathCommands(
          generator.thinning,
          generator.angle,
          generator.mass,
          generator.fixation,
          generator.pressureSensitive,
          generator.minWidth,
          generator.maxWidth,
        );
    }),
});
export const convertGeneratedPath = (id: Id): Command => ({
  label: 'Convert generated path',
  apply: (doc) =>
    changed(doc, (copy) => {
      const element = elementById(copy, id);
      if (element.type === 'path' && element.generator && !isEffectivelyLocked(copy, element)) delete element.generator;
    }),
});
export const transformElements = (
  ids: Iterable<Id>,
  transform: (current: Transform) => Transform,
  operation = 'transform',
): Command => {
  const selected = new Set(ids);
  const coalesceKey = `${operation}:${[...selected].sort().join(',')}`;
  return {
    label: 'Transform elements',
    coalesceKey,
    apply: (doc) =>
      changed(doc, (copy) =>
        copy.elements.forEach((element) => {
          if (selected.has(element.id) && !isEffectivelyLocked(copy, element))
            element.transform = transform(structuredClone(element.transform));
        }),
      ),
  };
};
export const moveElements = (ids: Iterable<Id>, delta: Point): Command => {
  const selected = [...new Set(ids)];
  const coalesceKey = `move:${[...selected].sort().join(',')}`;
  return {
    label: 'Move elements',
    coalesceKey,
    apply: (doc) =>
      changed(doc, (copy) => {
        const moving = new Set<Id>();
        const include = (id: Id) => {
          if (moving.has(id)) return;
          const element = elementById(copy, id);
          moving.add(id);
          if (element.type === 'group') element.childIds.forEach(include);
        };
        selected.forEach(include);
        copy.elements.forEach((element) => {
          if (moving.has(element.id) && !isEffectivelyLocked(copy, element)) {
            element.transform.x += delta.x;
            element.transform.y += delta.y;
          }
        });
      }),
  };
};
export const resizeElement = (id: Id, size: { width: number; height: number }, origin?: Point): Command =>
  transformElements(
    [id],
    (current) => ({
      ...current,
      ...(origin ?? {}),
      width: Math.max(0.1, size.width),
      height: Math.max(0.1, size.height),
    }),
    'resize',
  );
export const resizeElements = (ids: Iterable<Id>, bounds: Bounds): Command => {
  const selected = [...new Set(ids)];
  return {
    label: 'Resize elements',
    coalesceKey: `resize:${[...selected].sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const roots = topLevelSelection(copy, selected);
        const items = roots.map((id) => elementById(copy, id)).filter((item) => !isEffectivelyLocked(copy, item));
        if (!items.length) return;
        const source = elementBounds(
          items.map((item) => ({ ...item, transform: { ...item.transform, ...elementRootBounds(copy, item) } })),
        );
        const scaleX = bounds.width / Math.max(0.1, source.width);
        const scaleY = bounds.height / Math.max(0.1, source.height);
        const resizing = descendantIds(
          copy,
          items.map((item) => item.id),
        );
        copy.elements.forEach((element) => {
          if (!resizing.has(element.id) || isEffectivelyLocked(copy, element)) return;
          const transform = element.transform;
          const offset = elementRootOffset(copy, element);
          transform.x = bounds.x + (transform.x + offset.x - source.x) * scaleX - offset.x;
          transform.y = bounds.y + (transform.y + offset.y - source.y) * scaleY - offset.y;
          transform.width = Math.max(0.1, transform.width * scaleX);
          transform.height = Math.max(0.1, transform.height * scaleY);
        });
      }),
  };
};
export const rotateElements = (ids: Iterable<Id>, degrees: number): Command =>
  transformElements(ids, (current) => ({ ...current, rotation: ((degrees % 360) + 360) % 360 }), 'rotate');
export const rotateSelection = (ids: Iterable<Id>, center: Point, degrees: number): Command => {
  const selected = new Set(ids);
  return {
    label: 'Rotate selection',
    coalesceKey: `rotate:${[...selected].sort().join(',')}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        copy.elements.forEach((element) => {
          if (!selected.has(element.id) || element.type === 'group' || isEffectivelyLocked(copy, element)) return;
          const root = elementRootBounds(copy, element);
          const radians = (degrees * Math.PI) / 180;
          const itemCenter = { x: root.x + root.width / 2, y: root.y + root.height / 2 };
          const rotated = {
            x: center.x + Math.cos(radians) * (itemCenter.x - center.x) - Math.sin(radians) * (itemCenter.y - center.y),
            y: center.y + Math.sin(radians) * (itemCenter.x - center.x) + Math.cos(radians) * (itemCenter.y - center.y),
          };
          const offset = elementRootOffset(copy, element);
          element.transform.x = rotated.x - element.transform.width / 2 - offset.x;
          element.transform.y = rotated.y - element.transform.height / 2 - offset.y;
          element.transform.rotation = (((element.transform.rotation + degrees) % 360) + 360) % 360;
        });
      }),
  };
};
export const duplicateElements = (ids: Iterable<Id>, offset: Point = { x: 1, y: 1 }): Command => {
  const selected = new Set(ids);
  return {
    label: 'Duplicate elements',
    apply: (doc) =>
      changed(doc, (copy) => {
        const include = (id: Id) => {
          if (selected.has(id)) return;
          selected.add(id);
          const element = elementById(copy, id);
          if (element.type === 'group') element.childIds.forEach(include);
        };
        [...selected].forEach((id) => {
          const element = elementById(copy, id);
          if (element.type === 'group') element.childIds.forEach(include);
        });
        const source = copy.elements.filter((item) => selected.has(item.id));
        const replacements = new Map(source.map((item) => [item.id, uuid()]));
        const firstZIndex = copy.elements.length;
        for (const [index, item] of source.entries()) {
          const duplicate = structuredClone(item);
          duplicate.id = replacements.get(item.id)!;
          duplicate.name = `${item.name} copy`;
          duplicate.transform.x += offset.x;
          duplicate.transform.y += offset.y;
          duplicate.zIndex = firstZIndex + index;
          if (duplicate.groupId && replacements.has(duplicate.groupId))
            duplicate.groupId = replacements.get(duplicate.groupId);
          else delete duplicate.groupId;
          if (duplicate.type === 'group') duplicate.childIds = duplicate.childIds.map((id) => replacements.get(id)!);
          copy.elements.push(duplicate);
        }
        assertGroupInvariants(copy);
      }),
  };
};
export const setVisibility = (ids: Iterable<Id>, visible: boolean): Command => bulkPatch(ids, { visible });
export const setLocked = (ids: Iterable<Id>, locked: boolean): Command => bulkPatch(ids, { locked });
export const bulkPatch = (ids: Iterable<Id>, patch: Partial<Pick<ElementBase, 'visible' | 'locked'>>): Command => {
  const selected = new Set(ids);
  return {
    label: 'Edit elements',
    apply: (doc) =>
      changed(doc, (copy) =>
        copy.elements.forEach((item) => {
          if (selected.has(item.id)) Object.assign(item, structuredClone(patch));
        }),
      ),
  };
};
export type Alignment = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom';
export const alignElements = (ids: Iterable<Id>, alignment: Alignment): Command => {
  const selected = new Set(ids);
  return {
    label: `Align ${alignment}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const items = copy.elements.filter((item) => selected.has(item.id) && !isEffectivelyLocked(copy, item));
        if (items.length < 2) return;
        const left = Math.min(...items.map((item) => item.transform.x));
        const right = Math.max(...items.map((item) => item.transform.x + item.transform.width));
        const top = Math.min(...items.map((item) => item.transform.y));
        const bottom = Math.max(...items.map((item) => item.transform.y + item.transform.height));
        items.forEach((item) => {
          const t = item.transform;
          if (alignment === 'left') t.x = left;
          if (alignment === 'right') t.x = right - t.width;
          if (alignment === 'center-x') t.x = (left + right - t.width) / 2;
          if (alignment === 'top') t.y = top;
          if (alignment === 'bottom') t.y = bottom - t.height;
          if (alignment === 'center-y') t.y = (top + bottom - t.height) / 2;
        });
      }),
  };
};
/** Aligns each selected top-level element (or group subtree) inside an explicit label/zone boundary. */
export const alignElementsToBounds = (ids: Iterable<Id>, alignment: Alignment, bounds: Bounds): Command => {
  const selected = [...new Set(ids)];
  return {
    label: `Align ${alignment} to boundary`,
    apply: (doc) =>
      changed(doc, (copy) => {
        for (const id of topLevelSelection(copy, selected)) {
          const item = elementById(copy, id);
          if (isEffectivelyLocked(copy, item)) continue;
          const root = elementRootBounds(copy, item);
          const delta = { x: 0, y: 0 };
          if (alignment === 'left') delta.x = bounds.x - root.x;
          if (alignment === 'right') delta.x = bounds.x + bounds.width - root.x - root.width;
          if (alignment === 'center-x') delta.x = bounds.x + (bounds.width - root.width) / 2 - root.x;
          if (alignment === 'top') delta.y = bounds.y - root.y;
          if (alignment === 'bottom') delta.y = bounds.y + bounds.height - root.y - root.height;
          if (alignment === 'center-y') delta.y = bounds.y + (bounds.height - root.height) / 2 - root.y;
          const moving = descendantIds(copy, [id]);
          copy.elements.forEach((element) => {
            if (!moving.has(element.id) || isEffectivelyLocked(copy, element)) return;
            element.transform.x += delta.x;
            element.transform.y += delta.y;
          });
        }
      }),
  };
};
export const distributeElements = (ids: Iterable<Id>, axis: 'horizontal' | 'vertical'): Command => {
  const selected = new Set(ids);
  return {
    label: `Distribute ${axis}`,
    apply: (doc) =>
      changed(doc, (copy) => {
        const items = copy.elements
          .filter((item) => selected.has(item.id) && !isEffectivelyLocked(copy, item))
          .sort((a, b) => (axis === 'horizontal' ? a.transform.x - b.transform.x : a.transform.y - b.transform.y));
        if (items.length < 3) return;
        const position = (item: LabelElement) => (axis === 'horizontal' ? item.transform.x : item.transform.y);
        const extent = (item: LabelElement) => (axis === 'horizontal' ? item.transform.width : item.transform.height);
        const space =
          (position(items.at(-1)!) +
            extent(items.at(-1)!) -
            position(items[0]) -
            items.reduce((sum, item) => sum + extent(item), 0)) /
          (items.length - 1);
        let cursor = position(items[0]) + extent(items[0]) + space;
        for (const item of items.slice(1, -1)) {
          if (axis === 'horizontal') item.transform.x = cursor;
          else item.transform.y = cursor;
          cursor += extent(item) + space;
        }
      }),
  };
};
export const reorderElement = (id: Id, target: 'front' | 'back' | 'forward' | 'backward'): Command => ({
  label: `Move ${target}`,
  apply: (doc) =>
    changed(doc, (copy) => {
      const item = elementById(copy, id);
      const ordered = [...copy.elements].sort((a, b) => a.zIndex - b.zIndex);
      const current = ordered.indexOf(item);
      const next =
        target === 'front'
          ? ordered.length - 1
          : target === 'back'
            ? 0
            : target === 'forward'
              ? Math.min(current + 1, ordered.length - 1)
              : Math.max(current - 1, 0);
      ordered.splice(current, 1);
      ordered.splice(next, 0, item);
      ordered.forEach((element, index) => {
        element.zIndex = index;
      });
    }),
});
export const groupElements = (ids: Iterable<Id>): CreatedElementCommand => {
  const selected = [...new Set(ids)];
  const createdId = uuid();
  return {
    label: 'Group elements',
    createdId,
    apply: (doc) =>
      changed(doc, (copy) => {
        if (selected.length < 2) return;
        const children = selected.map((id) => elementById(copy, id));
        if (children.some((item) => item.groupId))
          throw new Error('Ungroup nested elements before grouping them again');
        const bounds = children.map((item) => elementRootBounds(copy, item));
        const x = Math.min(...bounds.map((item) => item.x));
        const y = Math.min(...bounds.map((item) => item.y));
        const right = Math.max(...bounds.map((item) => item.x + item.width));
        const bottom = Math.max(...bounds.map((item) => item.y + item.height));
        children.forEach((item) => {
          item.groupId = createdId;
        });
        copy.elements.push({
          id: createdId,
          type: 'group',
          name: 'Group',
          childIds: selected,
          transform: { x, y, width: right - x, height: bottom - y, rotation: 0 },
          zIndex: Math.max(...children.map((item) => item.zIndex)) + 1,
          visible: true,
          locked: false,
        });
        assertGroupInvariants(copy);
      }),
  };
};
const isInside = (document: LabelDocument, id: Id, ancestorId: Id): boolean => {
  let current = elementById(document, id);
  while (current.groupId) {
    if (current.groupId === ancestorId) return true;
    current = elementById(document, current.groupId);
  }
  return false;
};
/** Group changes can change inherited zone origins for an entire subtree. */
function rootPlacements(document: LabelDocument): Map<Id, Point> {
  return new Map(document.elements.map((element) => [element.id, elementRootBounds(document, element)]));
}
function restoreRootPlacements(document: LabelDocument, placements: Map<Id, Point>): void {
  invalidateDocumentIndex(document);
  for (const element of document.elements) {
    const previous = placements.get(element.id);
    if (!previous) continue;
    const offset = elementRootOffset(document, element);
    element.transform.x = previous.x - offset.x;
    element.transform.y = previous.y - offset.y;
  }
}
/** Adds an empty group so elements can be dropped into it from the layer list. */
export const createGroup = (name = 'Group'): CreatedElementCommand => {
  const createdId = uuid();
  return {
    label: 'Add group',
    createdId,
    apply: (doc) =>
      changed(doc, (copy) => {
        const zIndex = copy.elements.length ? Math.max(...copy.elements.map((item) => item.zIndex)) + 1 : 0;
        copy.elements.push({
          id: createdId,
          type: 'group',
          name,
          childIds: [],
          transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
          zIndex,
          visible: true,
          locked: false,
        });
        assertGroupInvariants(copy);
      }),
  };
};
/** Moves elements into a group, or to the root when `groupId` is undefined, keeping their placement on the label. */
export const moveToGroup = (ids: Iterable<Id>, groupId: Id | undefined): Command => {
  const moved = [...new Set(ids)];
  return {
    label: groupId ? 'Move into group' : 'Move out of group',
    apply: (doc) =>
      changed(doc, (copy) => {
        const placements = rootPlacements(copy);
        const target = groupId ? elementById(copy, groupId) : undefined;
        if (target && target.type !== 'group') throw new Error(`Target ${target.id} is not a group`);
        for (const id of moved) {
          const item = elementById(copy, id);
          if (target && (id === target.id || isInside(copy, target.id, id)))
            throw new Error('A group cannot be moved into itself');
          if (item.groupId === groupId) continue;
          if (item.groupId) {
            const parent = elementById(copy, item.groupId);
            if (parent.type === 'group') parent.childIds = parent.childIds.filter((child) => child !== id);
          }
          if (target?.type === 'group') {
            target.childIds.push(id);
            item.groupId = target.id;
          } else delete item.groupId;
        }
        restoreRootPlacements(copy, placements);
        assertGroupInvariants(copy);
      }),
  };
};
export const ungroup = (groupId: Id): Command => ({
  label: 'Ungroup elements',
  apply: (doc) =>
    changed(doc, (copy) => {
      const group = elementById(copy, groupId);
      if (group.type !== 'group') return;
      const placements = rootPlacements(copy);
      const parent = group.groupId ? elementById(copy, group.groupId) : undefined;
      if (parent && parent.type !== 'group') throw new Error(`Parent ${parent.id} is not a group`);
      copy.elements.forEach((item) => {
        if (item.groupId === groupId) {
          if (parent) item.groupId = parent.id;
          else delete item.groupId;
        }
      });
      if (parent) parent.childIds = parent.childIds.flatMap((id) => (id === groupId ? group.childIds : [id]));
      copy.elements = copy.elements.filter((item) => item.id !== groupId);
      restoreRootPlacements(copy, placements);
      assertGroupInvariants(copy);
    }),
});
export const updateDocument = (
  patch: Partial<Omit<LabelDocument, 'version' | 'elements' | 'resources' | 'fonts'>>,
  coalesceKey?: string,
): Command => ({
  label: 'Edit document',
  coalesceKey,
  apply: (doc) => changed(doc, (copy) => Object.assign(copy, structuredClone(patch))),
});

function topLevelSelection(document: LabelDocument, ids: Iterable<Id>): Id[] {
  const selected = new Set(ids);
  return [...selected].filter((id) => {
    let item = elementById(document, id);
    while (item.groupId) {
      if (selected.has(item.groupId)) return false;
      item = elementById(document, item.groupId);
    }
    return true;
  });
}

function descendantIds(document: LabelDocument, ids: Iterable<Id>): Set<Id> {
  const result = new Set<Id>();
  const include = (id: Id) => {
    if (result.has(id)) return;
    const item = elementById(document, id);
    result.add(id);
    if (item.type === 'group') item.childIds.forEach(include);
  };
  for (const id of ids) include(id);
  return result;
}

function elementBounds(items: LabelElement[]): Bounds {
  const x = Math.min(...items.map((item) => item.transform.x));
  const y = Math.min(...items.map((item) => item.transform.y));
  const right = Math.max(...items.map((item) => item.transform.x + item.transform.width));
  const bottom = Math.max(...items.map((item) => item.transform.y + item.transform.height));
  return { x, y, width: right - x, height: bottom - y };
}
// Resource references are ID-based. Two imports may intentionally share bytes
// while using different IDs, so content-hash deduplication would leave a newly
// placed element pointing at a resource that was never inserted.
export const addResource = (resource: LabelDocument['resources'][number]): Command => ({
  label: 'Import asset',
  apply: (doc) =>
    changed(doc, (copy) => {
      if (!copy.resources.some((item) => item.id === resource.id))
        copy.resources = [...copy.resources, structuredClone(resource)];
    }),
});
export const addFont = (font: LabelDocument['fonts'][number]): Command => ({
  label: 'Import font',
  apply: (doc) =>
    changed(doc, (copy) => {
      if (!copy.fonts.some((item) => item.sha256 === font.sha256)) copy.fonts = [...copy.fonts, structuredClone(font)];
    }),
});
