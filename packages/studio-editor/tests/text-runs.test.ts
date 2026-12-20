// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { renderPng, validateDocument } from '@makersbrain/printer-sdk/node';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FontResource, LabelDocument, TextElement } from '../src/model/model.js';
import {
  MIXED,
  boxStylePatch,
  faceToggle,
  insertRuns,
  normalizeRuns,
  rangeStyle,
  replaceRange,
  sliceRuns,
  styleRange,
  withText,
} from '../src/core/text/text-runs.js';
import { mergeText } from '../src/core/template/materialize.js';
import { patchElement } from '../src/core/commands.js';
import { bundledFace, withThermalFallback } from '../src/sources/fonts/bundled-fonts.js';
import { defaultDocument, downgradeSdkDocument, exportSvg, fromSdkDocument, toSdkDocument } from '../src/index.js';

const face = (id: string, file: string, weight: number): FontResource => ({
  id,
  name: `Inter ${weight}`,
  mimeType: 'font/ttf',
  sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
  data: readFileSync(file).toString('base64'),
  family: 'Inter',
  weight,
  style: 'normal',
});
const regular = face('inter-400', 'assets/fonts/inter-400.ttf', 400);
const bold = face('inter-700', 'assets/fonts/inter-700.ttf', 700);

const text = (patch: Partial<TextElement> = {}): TextElement => ({
  id: 'text',
  name: 'Label',
  type: 'text',
  text: 'Hello world',
  fontFamily: 'Inter',
  fontSize: 4,
  fontWeight: 400,
  fontResourceId: 'inter-400',
  horizontalAlign: 'left',
  verticalAlign: 'top',
  overflow: 'word-wrap',
  transform: { x: 1, y: 2, width: 40, height: 10, rotation: 0 },
  zIndex: 0,
  visible: true,
  locked: false,
  ...patch,
});
const boldFace = { fontFamily: 'Inter', fontWeight: 700, fontResourceId: 'inter-700' };
const label = (element: TextElement): LabelDocument => {
  const document = defaultDocument('2026-12-20T00:00:00Z');
  document.fonts = [regular, bold];
  document.elements = [element];
  return document;
};

describe('text runs', () => {
  it('keep only what differs from the box, merged and joined to the text', () => {
    const element = text({
      runs: [
        { text: 'Hel', fontSize: 4 },
        { text: 'lo', fontFamily: 'Inter', fontWeight: 400, fontResourceId: 'inter-400' },
        { text: ' wor', color: 'red' },
        { text: '', underline: true },
        { text: 'ld', color: 'red' },
      ],
    });
    expect(normalizeRuns(element)).toEqual([{ text: 'Hello' }, { text: ' world', color: 'red' }]);
    // Nothing styled: no runs at all.
    expect(normalizeRuns(text({ runs: [{ text: 'Hello ', fontSize: 4 }, { text: 'world' }] }))).toBeUndefined();
    // Runs that no longer spell the text are dropped, not misapplied.
    expect(normalizeRuns(text({ runs: [{ text: 'Help', color: 'red' }] }))).toBeUndefined();
  });

  it('style a selection, and report mixed settings', () => {
    const element = text();
    const runs = styleRange(element, 6, 11, boldFace);
    expect(runs).toEqual([{ text: 'Hello ' }, { text: 'world', ...boldFace }]);
    const styled = text({ runs });
    expect(rangeStyle(styled).fontWeight).toBe(MIXED);
    expect(rangeStyle(styled, 6, 11).fontWeight).toBe(700);
    expect(rangeStyle(styled, 0, 5).fontWeight).toBe(400);
    // A caret reports the character before it.
    expect(rangeStyle(styled, 8, 8).fontResourceId).toBe('inter-700');
    // Bold only, without naming the face: the selection keeps its family.
    expect(styleRange(element, 0, 5, { fontWeight: 700 })).toEqual([
      { text: 'Hello', fontFamily: 'Inter', fontWeight: 700, fontResourceId: 'inter-400' },
      { text: ' world' },
    ]);
    // Styling back to the box's settings leaves plain text.
    expect(styleRange(styled, 0, 11, { fontFamily: 'Inter', fontWeight: 400, fontResourceId: 'inter-400' })).toBe(
      undefined,
    );
  });

  it('styling the box makes every run forget that setting', () => {
    const styled = text({
      runs: [
        { text: 'Hello ', color: 'red' },
        { text: 'world', fontSize: 6, color: 'blue' },
      ],
    });
    const patch = boxStylePatch(styled, { color: 'green' });
    expect(patch.color).toBe('green');
    expect(patch.runs).toEqual([{ text: 'Hello ' }, { text: 'world', fontSize: 6 }]);
    expect(boxStylePatch(styled, { fontSize: 6, color: 'green' }).runs).toBeUndefined();
  });

  it('typing takes the style of the character before it', () => {
    const styled = text({ runs: [{ text: 'Hello ' }, { text: 'world', color: 'red' }] });
    expect(replaceRange(styled, 11, 11, '!').runs).toEqual([{ text: 'Hello ' }, { text: 'world!', color: 'red' }]);
    expect(replaceRange(styled, 6, 6, 'big ').runs).toEqual([{ text: 'Hello big ' }, { text: 'world', color: 'red' }]);
    expect(replaceRange(styled, 0, 0, '>').runs).toEqual([{ text: '>Hello ' }, { text: 'world', color: 'red' }]);
    // Deleting the styled word removes its run.
    expect(replaceRange(styled, 6, 11, '').runs).toBeUndefined();
    // Typing at a caret just before the styled word stays out of it.
    expect(withText(styled, 'Hello wide world', 11).runs).toEqual([
      { text: 'Hello wide ' },
      { text: 'world', color: 'red' },
    ]);
    // A whole new text keeps styles on the characters that did not change.
    expect(withText(styled, 'Hello wide world').runs).toEqual([
      { text: 'Hello wide ' },
      { text: 'world', color: 'red' },
    ]);
  });

  it('copied characters keep their look when pasted into another box', () => {
    const source = text({ runs: [{ text: 'Hello ' }, { text: 'world', ...boldFace, color: '#c0392b' }] });
    const copied = sliceRuns(source, 4, 9);
    expect(copied.map((run) => run.text)).toEqual(['o ', 'wor']);
    expect(copied[1]).toMatchObject({ ...boldFace, color: '#c0392b', fontSize: 4 });
    // Into a bigger, italic box: the copied characters stay upright at their size.
    const target = text({ text: 'Say !', fontSize: 6, fontStyle: 'italic' });
    const pasted = insertRuns(target, 4, 4, copied);
    expect(pasted.text).toBe('Say o wor!');
    expect(pasted.runs).toEqual([
      { text: 'Say ' },
      { text: 'o ', fontSize: 4, fontStyle: 'normal' },
      { text: 'wor', ...boldFace, fontSize: 4, fontStyle: 'normal', color: '#c0392b' },
      { text: '!' },
    ]);
    // Pasted over a selection, back into the box it came from: nothing left to say.
    expect(insertRuns(source, 0, 11, sliceRuns(source, 0, 11))).toEqual({ text: 'Hello world', runs: source.runs });
  });

  it('data merge keeps each value in the style of its placeholder', () => {
    const element = text({
      text: 'Hi {{name}}! {{date | default:""}}',
      runs: [{ text: 'Hi {{na' }, { text: 'me}}! ', color: 'red' }, { text: '{{date | default:""}}', underline: true }],
    });
    const merged = mergeText(element, { record: { name: 'Ada' } });
    expect(merged.text).toBe('Hi Ada! ');
    expect(merged.runs).toEqual([{ text: 'Hi Ada' }, { text: '! ', color: 'red' }]);
  });
});

describe('text runs kept in step', () => {
  it('a data merge ignores runs left behind by a text change', () => {
    const element = text({ text: '{{name}} is here', runs: [{ text: 'a', color: '#ff0000' }, { text: 'bc' }] });
    expect(mergeText(element, { record: { name: 'Bob' } })).toEqual({ text: 'Bob is here', runs: undefined });
  });

  it('a command that sets only the text carries the runs along', () => {
    const element = text({ runs: [{ text: 'Hello ' }, { text: 'world', color: 'red' }] });
    const changed = patchElement('text', { text: 'Hello big world' }).apply(label(element)).elements[0] as TextElement;
    expect(changed.runs).toEqual([{ text: 'Hello big ' }, { text: 'world', color: 'red' }]);
    const replaced = patchElement('text', { text: '{{name}}' }).apply(label(element)).elements[0] as TextElement;
    expect(replaced.runs?.map((run) => run.text).join('') ?? replaced.text).toBe('{{name}}');
  });

  it('Bold and Italic change only their own attribute, run by run', () => {
    const element = text({ text: 'foo bar', runs: [{ text: 'foo ' }, { text: 'bar', fontStyle: 'italic' }] });
    const fonts = [regular, bold];
    const runs = styleRange(element, 0, 7, faceToggle('bold', true, fonts));
    expect(runs).toEqual([
      { text: 'foo ', ...boldFace },
      { text: 'bar', ...boldFace, fontStyle: 'italic' },
    ]);
    const italic = styleRange(
      text({ text: 'plain bold', runs: [{ text: 'plain ' }, { text: 'bold', ...boldFace }] }),
      0,
      10,
      faceToggle('italic', true, fonts),
    );
    expect(italic).toEqual([
      { text: 'plain ', fontStyle: 'italic' },
      { text: 'bold', ...boldFace, fontStyle: 'italic' },
    ]);
  });
});

describe('text runs in documents', () => {
  const styled = text({ runs: [{ text: 'Hello ' }, { text: 'world', ...boldFace, color: '#c0392b', fontSize: 6 }] });

  it('write SDK runs and read back the exact editor runs', () => {
    const sdk = toSdkDocument(label(styled));
    expect(sdk.elements[0].runs).toEqual([
      { text: 'Hello ' },
      { text: 'world', fontResource: 'inter-700', fontSize: 6000, color: '#c0392b' },
    ]);
    expect(fromSdkDocument(sdk).elements[0]).toMatchObject({ text: 'Hello world', runs: styled.runs });
  });

  it('are accepted and printed by the printer SDK, and by a v4 one as a drawing', () => {
    const sdk = toSdkDocument(label(styled));
    expect(JSON.parse(validateDocument(JSON.stringify(sdk)))).toEqual([]);
    expect(renderPng(JSON.stringify(sdk)).length).toBeGreaterThan(0);
    const old = downgradeSdkDocument(sdk);
    expect(JSON.parse(validateDocument(JSON.stringify(old)))).toEqual([]);
    expect(renderPng(JSON.stringify(old)).length).toBeGreaterThan(0);
  });

  it('name the face a run prints in whenever it is not the box face, null for the built-in one', () => {
    const builtin = text({ runs: [{ text: 'Hello ' }, { text: 'world', fontFamily: 'sans-serif', fontWeight: 400 }] });
    const sdk = toSdkDocument(label(builtin));
    expect(sdk.elements[0].runs).toEqual([{ text: 'Hello ' }, { text: 'world', fontResource: null }]);
    expect(JSON.parse(validateDocument(JSON.stringify(sdk)))).toEqual([]);
    expect(fromSdkDocument(sdk).elements[0]).toMatchObject({ runs: builtin.runs });
    // Raw SDK runs from elsewhere read null as the built-in face.
    sdk.elements[0].runs = [{ text: 'Hello ', fontResource: null }, { text: 'world' }];
    expect((fromSdkDocument(sdk).elements[0] as TextElement).runs).toEqual([
      { text: 'Hello ', fontFamily: 'sans-serif', fontWeight: 400 },
      { text: 'world' },
    ]);
    // A run that changes only italic takes the label's italic face of the same family and weight.
    const italic = { ...regular, id: 'inter-400i', style: 'italic' as const };
    const document = label(
      text({ fontResourceId: undefined, runs: [{ text: 'Hello ' }, { text: 'world', fontStyle: 'italic' }] }),
    );
    document.fonts = [regular, italic];
    expect(toSdkDocument(document).elements[0]).toMatchObject({
      fontResource: 'inter-400',
      runs: [{ text: 'Hello ' }, { text: 'world', fontResource: 'inter-400i', fontStyle: 'italic' }],
    });
  });

  it('print a run in the bundled face when its own face is not embedded and cannot show its text', async () => {
    const element = text({
      text: 'Thé au jasmin',
      runs: [{ text: 'Thé', fontFamily: 'sans-serif', fontWeight: 700 }, { text: ' au jasmin' }],
    });
    const document = label(element);
    document.resources.push({
      id: 'dejavu-700',
      name: 'DejaVu Sans Bold',
      mimeType: 'font/ttf',
      sha256: bundledFace('DejaVu Sans', 700)!.sha256,
      data: '',
    });
    const second = structuredClone(document);
    (second.elements[0] as TextElement).runs![0].text = 'Tea';
    (second.elements[0] as TextElement).text = 'Tea au jasmin';
    const rows = await withThermalFallback([document, second]);
    // Every row's run in that face gets the same one, ASCII or not; the box keeps its own face.
    for (const row of rows) {
      expect(row.elements[0]).toMatchObject({ fontResourceId: 'inter-400' });
      expect((toSdkDocument(row).elements[0].runs as unknown[])[0]).toMatchObject({ fontResource: 'dejavu-700' });
    }
    expect(element.runs![0].fontResourceId).toBeUndefined();
    // Text the built-in face can show is left alone.
    const plain = label(
      text({ runs: [{ text: 'Hello ', fontFamily: 'sans-serif', fontWeight: 400 }, { text: 'world' }] }),
    );
    expect((await withThermalFallback([plain]))[0]).toBe(plain);
  });

  it('read runs another program changed from the SDK fields', () => {
    const sdk = toSdkDocument(label(styled));
    sdk.elements[0].runs = [{ text: 'Hello ', color: '#00ff00' }, { text: 'world' }];
    const element = fromSdkDocument(sdk).elements[0] as TextElement;
    expect(element.runs).toEqual([{ text: 'Hello ', color: '#00ff00' }, { text: 'world' }]);
  });

  it('send styled text to a v4 printer as an outline drawing', () => {
    const sdk = downgradeSdkDocument(toSdkDocument(label(styled)));
    const element = sdk.elements[0];
    expect(element).toMatchObject({ id: 'text', type: 'svg' });
    expect(element.runs).toBeUndefined();
    const drawing = sdk.resources.find((resource) => resource.id === element.resource)!;
    expect(drawing.mediaType).toBe('image/svg+xml');
    const svg = atob(drawing.dataBase64);
    // v4 prints in black, like plain text once its colour is dropped.
    expect(svg).toContain('fill="#000000"');
    expect(svg).not.toContain('#c0392b');
    expect(svg.match(/<path /g)?.length).toBe(2);
    // Without an embedded face there is nothing to outline: plain text, which v4 prints.
    const unembedded = text({
      fontResourceId: undefined,
      fontFamily: 'sans-serif',
      runs: [{ text: 'Hello ' }, { text: 'world', color: 'red' }],
    });
    const document = label(unembedded);
    document.fonts = [];
    const plain = downgradeSdkDocument(toSdkDocument(document)).elements[0];
    expect(plain).toMatchObject({ type: 'text', text: 'Hello world' });
    expect(plain.runs).toBeUndefined();
  });

  it('export runs as SVG spans', () => {
    const svg = new TextDecoder().decode(exportSvg(label(styled)));
    expect(svg).toContain('<tspan font-family="Inter" font-weight="700" font-size="6" fill="#c0392b">world</tspan>');
    expect(svg).toContain('>Hello <tspan');
  });
});

describe('text run outlines', () => {
  let outlineTextElement: typeof import('../src/core/text/text-outline.js').outlineTextElement;
  beforeAll(async () => {
    (globalThis as unknown as { self: unknown }).self = globalThis;
    ({ outlineTextElement } = await import('../src/core/text/text-outline.js'));
  });
  it('draws each run in its own face and size', () => {
    const plain = outlineTextElement(text(), regular);
    const styled = outlineTextElement(
      text({ runs: [{ text: 'Hello ' }, { text: 'world', ...boldFace, fontSize: 8 }] }),
      regular,
      (id) => [regular, bold].find((font) => font.id === id),
    );
    expect(styled.transform).toEqual(plain.transform);
    // The bold, larger word draws different outlines in the same box.
    expect(styled.commands).not.toEqual(plain.commands);
  });
});
