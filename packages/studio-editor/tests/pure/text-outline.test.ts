import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FontResource, TextElement } from '../../src/model/model.js';

const base64 = readFileSync('assets/fonts/inter-400.ttf').toString('base64');
const font: FontResource = {
  id: 'font',
  name: 'Inter',
  mimeType: 'font/ttf',
  sha256: 'test',
  data: base64,
  family: 'Inter',
  weight: 400,
  style: 'normal',
};
const text: TextElement = {
  id: 'text',
  name: 'Label',
  type: 'text',
  text: 'ABC',
  fontFamily: 'Inter',
  fontSize: 4,
  fontWeight: 400,
  fontResourceId: 'font',
  horizontalAlign: 'left',
  verticalAlign: 'top',
  overflow: 'clip',
  transform: { x: 1, y: 2, width: 20, height: 8, rotation: 0 },
  zIndex: 0,
  visible: true,
  locked: false,
};

describe('text outlines', () => {
  let outlineTextElement: typeof import('../../src/core/text/text-outline.js').outlineTextElement;
  beforeAll(async () => {
    (globalThis as unknown as { self: unknown }).self = globalThis;
    ({ outlineTextElement } = await import('../../src/core/text/text-outline.js'));
  });
  it('converts embedded glyphs into normalized editable paths', () => {
    const path = outlineTextElement(text, font);
    expect(path.type).toBe('path');
    expect(path.sourceText).toBe('ABC');
    expect(path.sourceFontResourceId).toBe('font');
    expect(path.commands.length).toBeGreaterThan(3);
    expect(path.commands.flatMap((command) => command.values).every((value) => value >= 0 && value <= 1)).toBe(true);
  });
});
