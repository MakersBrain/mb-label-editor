// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page, type Worker } from '@playwright/test';

/**
 * Story E2-47: the engine keeps only the resources of the open documents, so a document that replaces another reuses
 * the memory the first one's images took. WebAssembly memory never shrinks: what the worker's Studio module holds is
 * read as the E2-42 harness's `store` mode reads it, the bytes of its memory (`__mbStudioMemory`, test mode only), and
 * each document's growth is counted from the memory before the first. Each document is opened as a user opens a file:
 * through the File menu's Upload input, so the app checks it (`validateCanonical`, which puts its resources) before it
 * replaces the open one. The app tells the engine to stop keeping the open document first (`replacingEngineDocument`).
 *
 * The images are those of the E2-42 record scaled to what a file may hold: the module checks a file in at most 16 MiB
 * of JSON, the base64 of its images included, so each document has 20 images of 12,000,000 bytes in all (16,000,000
 * characters of base64) where the record had 50,000,000, in the mixed sizes of seed 42 (`mixedSizes`), their bytes a
 * xorshift sequence of the document and the image, so no two documents share one.
 */

const root = new URL('../../', import.meta.url).pathname;

/** Opens the app and defines, in the page, how to make a document of images and open it in the engine. */
async function openApp(page: Page): Promise<Worker> {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.evaluate(
    async ({ base }) => {
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const { serializeDocument } = await import(`${base}packages/studio-editor/dist/formats/index.js`);
      const hex = (bytes: ArrayBuffer) =>
        [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      /** A document of images of `sizes`, the bytes of each a sequence of `seed` and its index. */
      const make = async (sizes: number[], seed: number) => {
        const document = defaultDocument();
        document.title = `E2-47 ${seed}`;
        for (const [index, size] of sizes.entries()) {
          const bytes = new Uint8Array(size);
          let x = (seed * 1000 + index + 1) >>> 0;
          const words = new Uint32Array(bytes.buffer, 0, size >> 2);
          for (let i = 0; i < words.length; i++) {
            x ^= x << 13;
            x >>>= 0;
            x ^= x >>> 17;
            x ^= x << 5;
            x >>>= 0;
            words[i] = x;
          }
          const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
          let binary = '';
          for (let i = 0; i < size; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          const id = `res-e247-${seed}-${index}`;
          document.resources.push({ id, name: `image ${index}`, mimeType: 'image/png', sha256, data: btoa(binary) });
        }
        return document;
      };
      /** Opens a file of a document of `sizes` in the editor, as Upload does; gives the resources the worker put. */
      const open = async (sizes: number[], seed: number) => {
        const text = serializeDocument(await make(sizes, seed));
        const input = document.querySelector<HTMLInputElement>('input[type=file][accept*=".mbs.json"]')!;
        const files = new DataTransfer();
        files.items.add(new File([text], `e2-47-${seed}.mbs.json`, { type: 'application/json' }));
        input.files = files.files;
        window.__mbPerf!.reset();
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const footer = () => document.querySelector('footer')?.textContent ?? '';
        const started = performance.now();
        while (!footer().includes(`Opened E2-47 ${seed}`)) {
          if (performance.now() - started > 60_000) throw new Error(`Not opened: ${footer()}`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return window.__mbPerf!.worker.filter((name) => name === 'putResource').length;
      };
      (window as unknown as { __e247: { open: typeof open } }).__e247 = { open };
    },
    { base: `/@fs${root}` },
  );
  const workers = page.workers().filter((item) => /engine-worker/.test(item.url()));
  if (workers.length !== 1) throw new Error(`${workers.length} engine workers.`);
  return workers[0];
}

const memory = (worker: Worker) =>
  worker.evaluate(() => (self as unknown as { __mbStudioMemory: () => number }).__mbStudioMemory());
const open = (page: Page, sizes: number[], seed: number) =>
  page.evaluate(
    ({ sizes, seed }) =>
      (window as unknown as { __e247: { open(sizes: number[], seed: number): Promise<number> } }).__e247.open(
        sizes,
        seed,
      ),
    { sizes, seed },
  );

/** 20 sizes summing to `total`, from a linear congruential sequence of seed `seed` (42 is the record's mixed set). */
function mixedSizes(count: number, total: number, seed: number) {
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const weights = Array.from({ length: count }, () => 0.2 + next() * 2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((weight) => Math.floor((weight / sum) * total));
  sizes[0] += total - sizes.reduce((a, b) => a + b, 0);
  return sizes;
}
/** The bytes of a document's images: the most whose base64 and the document's structure fit in 16 MiB of JSON. */
const TOTAL = 12_000_000;
const MIXED = mixedSizes(20, TOTAL, 42);
/** The most bytes of one image a file may hold: its base64 within the 8 MiB of `ProcessingLimits::max_resource_bytes`. */
const LARGEST = 6 * 1024 * 1024;
const percent = (value: number) => `${(value * 100).toFixed(1)} %`;

test.describe('the engine keeps only the open documents resources (E2-47)', () => {
  test.slow();

  test('a document that replaces another takes at most 10 % more memory than the first took', async ({ page }) => {
    const worker = await openApp(page);
    const base = await memory(worker);
    expect(await open(page, MIXED, 1)).toBe(20);
    const first = (await memory(worker)) - base;
    expect(first).toBeGreaterThanOrEqual(TOTAL);
    // The same sizes in reverse order, other images: the list goes first, so the first document's are freed.
    expect(await open(page, [...MIXED].reverse(), 2)).toBe(20);
    const second = (await memory(worker)) - base;
    test.info().annotations.push({
      type: 'memory',
      description: `first ${first}, after the second ${second} (${percent(second / first - 1)} over the first)`,
    });
    expect(second).toBeLessThanOrEqual(first * 1.1);
  });

  test('twenty documents, each replacing the last, take at most 20 % more memory than the first', async ({ page }) => {
    test.setTimeout(600_000);
    const worker = await openApp(page);
    const base = await memory(worker);
    const orders = [
      (sizes: number[]) => sizes,
      (sizes: number[]) => [...sizes].reverse(),
      (sizes: number[]) => [...sizes].sort((a, b) => a - b),
      (sizes: number[]) => [...sizes].sort((a, b) => b - a),
    ];
    const growth: number[] = [];
    for (let step = 0; step < 20; step++) {
      expect(await open(page, orders[step % 4](mixedSizes(20, TOTAL, 42 + step)), step + 1)).toBe(20);
      growth.push((await memory(worker)) - base);
    }
    const max = Math.max(...growth);
    test.info().annotations.push({
      type: 'memory',
      description: `first ${growth[0]}, max ${max} (${percent(max / growth[0] - 1)} over the first): ${growth.join(', ')}`,
    });
    expect(max).toBeLessThanOrEqual(growth[0] * 1.2);
  });

  test('records what one image larger than any freed block takes, without a bound', async ({ page }) => {
    const worker = await openApp(page);
    const base = await memory(worker);
    // Small images first, 4,000,000 bytes in all, ascending: freed together, they make a block smaller than the image
    // that replaces them, the largest a file may hold.
    await open(
      page,
      mixedSizes(20, 4_000_000, 42).sort((a, b) => a - b),
      1,
    );
    const first = (await memory(worker)) - base;
    // No freed block holds the one image: the memory grows by about its size.
    expect(await open(page, [LARGEST], 2)).toBe(1);
    const second = (await memory(worker)) - base;
    test.info().annotations.push({
      type: 'memory',
      description: `first ${first}, after one image of ${LARGEST} bytes ${second} (${percent(second / first - 1)} over the first)`,
    });
    expect(second).toBeGreaterThan(first);
  });
});
