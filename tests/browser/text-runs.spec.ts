// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';

type Align = 'left' | 'center' | 'right';

/** A v5 label with one text box per alignment, each holding two styled runs that fit on one line. */
function runsDocument(aligns: Align[]) {
  return {
    version: 5,
    name: 'Styled runs',
    media: {
      width: 100000,
      height: 40000,
      unit: 'micrometre',
      dpi: 203,
      orientation: 'landscape',
      printableBounds: { x: 0, y: 0, width: 100000, height: 40000 },
      shape: 'rectangle',
      continuous: false,
      zones: [],
    },
    coordinateSystem: { unit: 'micrometre', origin: 'top-left', rounding: 'half-away-from-zero' },
    elements: aligns.map((align, index) => ({
      type: 'text',
      id: `runs-${align}`,
      zOrder: index,
      visible: true,
      locked: false,
      groupId: null,
      constraints: null,
      transform: { x: 2000, y: 2000 + index * 12000, width: 90000, height: 10000, rotationMillidegrees: 0 },
      text: 'Hello world',
      fontResource: null,
      fontSize: 4000,
      horizontalAlign: align,
      verticalAlign: 'top',
      overflow: 'word-wrap',
      runs: [{ text: 'Hello ' }, { text: 'world', color: '#c0392b', underline: true }],
    })),
    resources: [],
    fields: [],
    extensions: {},
  };
}

async function openDocument(page: Page, document: object) {
  await page.goto('/');
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await expect(input).toBeAttached();
  await input.setInputFiles({
    name: 'runs.mbs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await expect(page.locator('footer')).toContainText('Opened');
}

/** Where each run of each text box sits, relative to its text body. */
function runBoxes(page: Page) {
  return page.locator('.text-body').evaluateAll((bodies) =>
    bodies.map((body) => {
      const outer = body.getBoundingClientRect();
      return [...body.querySelectorAll(':scope > .text-run')].map((run) => {
        const box = run.getBoundingClientRect();
        return { text: run.textContent, top: box.top, left: box.left - outer.left, right: outer.right - box.right };
      });
    }),
  );
}

test('styled runs share one line and follow the text alignment', async ({ page }) => {
  const aligns: Align[] = ['left', 'center', 'right'];
  await openDocument(page, runsDocument(aligns));
  await expect(page.locator('.text-body > .text-run')).toHaveCount(6);
  const boxes = await runBoxes(page);
  expect(boxes).toHaveLength(3);
  for (const [index, align] of aligns.entries()) {
    const [hello, world] = boxes[index]!;
    expect(hello!.text).toBe('Hello ');
    expect(world!.text).toBe('world');
    // One line: both runs start at the same height, the second after the first.
    expect(Math.abs(hello!.top - world!.top), `${align}: same line`).toBeLessThan(1);
    expect(world!.left, `${align}: second run follows the first`).toBeGreaterThan(hello!.left);
    // The line, not each run, takes the box's alignment.
    if (align === 'left') expect(hello!.left, 'left: starts at the left edge').toBeLessThan(2);
    if (align === 'right') expect(world!.right, 'right: ends at the right edge').toBeLessThan(2);
    if (align === 'center')
      expect(Math.abs(hello!.left - world!.right), 'center: equal space on both sides').toBeLessThan(2);
  }
});
