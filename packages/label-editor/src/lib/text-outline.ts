// SPDX-License-Identifier: AGPL-3.0-or-later
import { parse } from 'opentype.js';
import type { FontResource, PathCommand, PathElement, TextElement } from './model.js';

/** Converts an embedded-font text element to normalized editable path commands. */
export function outlineTextElement(element: TextElement, font: FontResource): PathElement {
  const binary = atob(font.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const parsed = parse(bytes.buffer);
  const commands: PathCommand[] = [];
  const points: number[] = [];
  element.text.split('\n').forEach((line, lineIndex) => {
    let cursor = 0;
    for (const character of line) {
      const glyph = parsed.charToGlyph(character);
      const path = glyph.getPath(cursor, element.fontSize * (lineIndex + 1) * 1.2, element.fontSize, undefined, parsed);
      cursor += ((glyph.advanceWidth ?? parsed.unitsPerEm) / parsed.unitsPerEm) * element.fontSize;
      for (const command of path.commands) {
        if (command.type === 'M' || command.type === 'L') {
          commands.push({ kind: command.type, values: [command.x, command.y] });
          points.push(command.x, command.y);
        } else if (command.type === 'C') {
          commands.push({ kind: 'C', values: [command.x1, command.y1, command.x2, command.y2, command.x, command.y] });
          points.push(command.x1, command.y1, command.x2, command.y2, command.x, command.y);
        } else if (command.type === 'Q') {
          commands.push({ kind: 'Q', values: [command.x1, command.y1, command.x, command.y] });
          points.push(command.x1, command.y1, command.x, command.y);
        } else if (command.type === 'Z') commands.push({ kind: 'Z', values: [] });
      }
    }
  });
  if (!points.length) throw new Error('The selected text has no drawable glyph outlines.');
  const xs = points.filter((_, index) => index % 2 === 0),
    ys = points.filter((_, index) => index % 2 === 1);
  const minX = Math.min(...xs),
    minY = Math.min(...ys),
    width = Math.max(1e-9, Math.max(...xs) - minX),
    height = Math.max(1e-9, Math.max(...ys) - minY);
  return {
    id: element.id,
    name: `${element.name} outline`,
    type: 'path',
    commands: commands.map((command) => ({
      kind: command.kind,
      values: command.values.map(
        (value, index) => (index % 2 ? value - minY : value - minX) / (index % 2 ? height : width),
      ) as never,
    })) as PathCommand[],
    strokeWidth: 0,
    filled: true,
    fillColor: 'black',
    sourceText: element.text,
    sourceFontResourceId: font.id,
    transform: structuredClone(element.transform),
    zIndex: element.zIndex,
    visible: element.visible,
    locked: element.locked,
    groupId: element.groupId,
    constraints: structuredClone(element.constraints),
  };
}
