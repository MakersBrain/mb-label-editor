// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createResourceRetainer,
  documentHashes,
  holdResources,
  type OpenDocument,
} from '../src/engine/resource-retainer.js';

/**
 * Story E2-47: what the editor tells the engine to keep, and when (src/engine/resource-retainer.ts). The engine is a
 * spy here; resource-store.test.ts runs the list through the engine worker.
 */

const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((digit) => digit.repeat(64));
/** A document of the editor's model with the resources and embedded fonts of `hashes`. */
const documentOf = (resources: string[], fonts: string[] = []) => ({
  resources: resources.map((sha256) => ({ id: sha256, name: 'a.png', mimeType: 'image/png', sha256, data: 'AAAA' })),
  fonts: fonts.map((sha256) => ({ id: sha256, family: 'Font', sha256, data: 'AAAA' })),
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A retainer over a spy engine, with one open document whose session and document a test changes. */
function setup(retain = vi.fn((_keep: string[]): Promise<void> | undefined => Promise.resolve())) {
  const retainer = createResourceRetainer({ retain });
  const open: { session: number; document: unknown } = { session: 1, document: documentOf([a]) };
  const source = (): OpenDocument => open;
  const close = retainer.open(source);
  return { retainer, retain, open, close, source };
}

describe('the hashes the editor keeps (E2-47)', () => {
  it('lists every SHA-256 of 64 lower-case hex digits in a document, its fonts included, and no other value', () => {
    const value = {
      ...documentOf([a, 'not-a-hash', 'A'.repeat(64)], [b]),
      bytes: new Uint8Array(64),
      nested: [{ deeper: { sha256: c } }],
      extensions: { sha256: 42 },
    };
    expect([...documentHashes(value)].sort()).toEqual([a, b, c]);
  });

  it('sends the list as a document opens, and at once when another replaces it', () => {
    const { retainer, retain, open } = setup();
    expect(retain.mock.calls).toEqual([[[a]]]);
    open.session = 2;
    open.document = documentOf([b], [c]);
    retainer.changed();
    expect(retain.mock.calls).toEqual([[[a]], [[b, c]]]);
  });

  it('sends edits inside an open document at most once a second, and only a list that changed', () => {
    const { retainer, retain, open } = setup();
    retain.mockClear();
    open.document = documentOf([a, b]);
    retainer.changed();
    open.document = documentOf([b]);
    retainer.changed();
    expect(retain).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(retain).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(retain.mock.calls).toEqual([[[b]]]);
    // An edit that keeps the same resources sends nothing.
    open.document = { ...documentOf([b]), title: 'edited' };
    retainer.changed();
    vi.advanceTimersByTime(1_000);
    expect(retain).toHaveBeenCalledOnce();
  });

  it('sends the list before the first call made after a document was replaced', async () => {
    const { retainer, retain, open } = setup();
    const order: string[] = [];
    retain.mockImplementation((keep) => {
      order.push(`retain ${keep.join()}`);
      return Promise.resolve();
    });
    const sdk = retainer.wrap({
      buildInfo: { version: '1' },
      render: vi.fn(async (document: unknown) => {
        order.push(`render ${[...documentHashes(document)].join()}`);
      }),
      retainResources: vi.fn(),
    });
    await sdk.render(open.document);
    open.session = 2;
    open.document = documentOf([b]);
    // The app has not reported the change yet: the call sends the list first, in the same turn.
    await sdk.render(open.document);
    retainer.changed();
    await sdk.render(open.document);
    expect(order).toEqual([`render ${a}`, `retain ${b}`, `render ${b}`, `render ${b}`]);
    expect(sdk.buildInfo).toEqual({ version: '1' });
    expect(holdResources(sdk, documentOf([c]))).toBeTypeOf('function');
  });

  it('sends nothing before a document opens: a new engine holds nothing', async () => {
    const retain = vi.fn((_keep: string[]) => Promise.resolve());
    const sdk = createResourceRetainer({ retain }).wrap({ validate: vi.fn(async () => true) });
    await sdk.validate();
    expect(retain).not.toHaveBeenCalled();
  });

  it('keeps what a running job holds until it ends, then drops it within a second', () => {
    const { retainer, retain, open } = setup();
    const sdk = retainer.wrap({});
    const release = holdResources(sdk, [{ document: documentOf([c]) }, { document: documentOf([d]) }]);
    open.session = 2;
    open.document = documentOf([b]);
    retainer.changed();
    expect(retain.mock.calls.at(-1)).toEqual([[b, c, d]]);
    release();
    release();
    vi.advanceTimersByTime(1_000);
    expect(retain.mock.calls.at(-1)).toEqual([[b]]);
    expect(retain).toHaveBeenCalledTimes(3);
    // An SDK the retainer did not wrap holds nothing, and its release does nothing.
    expect(() => holdResources({}, documentOf([c]))()).not.toThrow();
  });

  it('sends again on the next change a list that failed, or that found no engine', async () => {
    const retain = vi.fn((_keep: string[]): Promise<void> | undefined => undefined);
    const { retainer, open } = setup(retain);
    expect(retain).toHaveBeenCalledOnce();
    // No engine yet: the next change sends at once, even inside the same document.
    retain.mockImplementation(() => Promise.reject(new Error('The label engine stopped. Try again.')));
    retainer.changed();
    expect(retain).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    retain.mockImplementation(() => Promise.resolve());
    open.document = documentOf([a]);
    retainer.changed();
    expect(retain).toHaveBeenCalledTimes(3);
    retainer.changed();
    vi.advanceTimersByTime(1_000);
    expect(retain).toHaveBeenCalledTimes(3);
  });

  it('sends the list without a document being replaced, keeping the other documents and the jobs', () => {
    const { retainer, retain, open, source } = setup();
    const other = { session: 'copy', document: documentOf([b]) };
    retainer.open(() => other);
    const release = retainer.hold(documentOf([c]));
    const leaving = retainer.replacing(source);
    expect(retain.mock.calls.at(-1)).toEqual([[b, c]]);
    // The file's check runs through the SDK meanwhile: no session changed, so nothing more is sent.
    const sdk = retainer.wrap({ validateCanonical: vi.fn() });
    sdk.validateCanonical();
    expect(retain.mock.calls.at(-1)).toEqual([[b, c]]);
    // Replaced: the new document is kept at once, even before the opener ends.
    open.session = 2;
    open.document = documentOf([d]);
    retainer.changed();
    expect(retain.mock.calls.at(-1)).toEqual([[b, c, d]]);
    leaving();
    release();
    vi.advanceTimersByTime(1_000);
    expect(retain.mock.calls.at(-1)).toEqual([[b, d]]);
  });

  it('keeps the document again once an open that replaced nothing ends', () => {
    const { retainer, retain, source } = setup();
    const leaving = retainer.replacing(source);
    expect(retain.mock.calls.at(-1)).toEqual([[]]);
    leaving();
    leaving();
    vi.advanceTimersByTime(1_000);
    expect(retain.mock.calls.at(-1)).toEqual([[a]]);
  });

  for (const [ending, error] of [
    ['rejects', new Error('The printer refused the job.')],
    ['is cancelled', new DOMException('The print was cancelled.', 'AbortError')],
  ] as const)
    it(`releases a print's documents when its planBatch ${ending}, so the next list drops them`, async () => {
      const { retainer, retain, open } = setup();
      let during: string[] | undefined;
      const sdk = retainer.wrap({
        planBatch: async (_documents: unknown) => {
          // Another document replaces the open one while the print runs: the list keeps the print's labels.
          open.session = 2;
          open.document = documentOf([b]);
          retainer.changed();
          during = retain.mock.calls.at(-1)?.[0];
          throw error;
        },
      });
      await expect(sdk.planBatch([documentOf([c]), documentOf([d])])).rejects.toBe(error);
      expect(during).toEqual([b, c, d]);
      vi.advanceTimersByTime(1_000);
      expect(retain.mock.calls.at(-1)).toEqual([[b]]);
    });

  it("releases a print's documents when its planBatch throws before it starts", () => {
    const { retainer, retain, open } = setup();
    const sdk = retainer.wrap({
      planBatch: (_documents: unknown): Promise<void> => {
        throw new Error('No printer.');
      },
    });
    expect(() => sdk.planBatch([documentOf([c])])).toThrow('No printer.');
    // The next list, sent at once for a replaced document, keeps nothing of the print.
    open.session = 2;
    retainer.changed();
    expect(retain.mock.calls.at(-1)).toEqual([[a]]);
  });

  it('drops a closed document at once', () => {
    const { retainer, retain, close } = setup();
    const other = { session: 'copy', document: documentOf([b]) };
    const closeOther = retainer.open(() => other);
    expect(retain.mock.calls.at(-1)).toEqual([[a, b]]);
    closeOther();
    expect(retain.mock.calls.at(-1)).toEqual([[a]]);
    close();
    expect(retain.mock.calls.at(-1)).toEqual([[]]);
    retainer.dispose();
  });
});
