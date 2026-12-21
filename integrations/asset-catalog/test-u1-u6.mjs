// Exercise the universal editor design items U1 to U6 at desktop, tablet and phone sizes.
// Set SHOTS=<directory> to also save a screenshot of every view at every size.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const file = pathToFileURL(resolve('dist/concepts', process.argv[2] || 'single-inspector.html'));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const views = {
  U1: ['#home-new', '#new-page', '#new-sheet', '#new-card', '#new-poster', '#new-custom'],
  U2: ['#pages', '#pages-size'],
  U3: ['#swatches', '#swatch-pick', '#spot'],
  U4: ['#output', '#output-new', '#output-thermal', '#output-sheet', '#output-converted'],
  U5: ['#export-dialog', '#review-print', '#review-sheet'],
  U6: ['#proof', '#proof-thermal', '#proof-sheet', '#proof-cut', '#import-pdf', '#import-svg', '#import-pptx'],
};
const sizes = [
  ['desktop', 1440, 900],
  ['tablet', 1024, 768],
  ['tablet-portrait', 768, 1024],
  ['phone', 390, 844],
];
const browser = await chromium.launch({
  executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
});
const errors = [];
async function open(name, width, height, touch = false) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch && width < 700,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  await page.route(/^https?:/, (route) => {
    if (route.request().url() === 'https://api.fontsource.org/v1/fonts?type=google')
      return route.fulfill({ contentType: 'application/json', body: '[]' });
    errors.push('Unexpected request to ' + new URL(route.request().url()).origin);
    return route.abort();
  });
  return { context, page };
}
const ready = {
  '#pages': '.u-pages',
  '#swatch-pick': '.u-tiles',
  '#spot': '.u-swatch-edit',
  '#output': '.u-prof-list',
  '#export-dialog': '.u-dialog',
  '#review-print': '.u-target-set',
  '#proof-thermal': '.u-proof-canvas',
  '#proof-cut': '.u-changes',
  '#import-pdf': '.u-fidelity',
  '#import-svg': '.u-fidelity',
};
const go = async (page, hash) => {
  await page.goto(file.href + hash);
  await page.reload();
  await page
    .locator(ready[hash] || '.workspace')
    .first()
    .waitFor();
};
const visible = (page, id) => page.locator(`[data-do="${id}"]:visible`).first();
const click = (page, id) => visible(page, id).click();
const order = (page) => page.locator('.u-page-cap span').allTextContents();
const focusedPage = (page) => page.evaluate(() => document.activeElement?.dataset?.upagebtn);
const focused = (page) =>
  page.evaluate(
    () =>
      document.activeElement?.dataset?.do ||
      document.activeElement?.dataset?.u ||
      document.activeElement?.className ||
      document.activeElement?.tagName,
  );
const inDialog = (page) => page.evaluate(() => !!document.activeElement?.closest('.u-dialog'));
// Controls of the new views that are hit through less than 44 by 44 px.
const smallTargets = (page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '#mb-inspector [data-do^="u"], #mb-inspector [data-u], #mb-inspector .u-grip, #mb-inspector .u-page-tools button',
      ),
    ]
      .filter((el) => el.offsetParent)
      // A checkbox or radio is hit through its whole label.
      .map((el) => [
        el.dataset.do || el.dataset.u || el.className,
        ((['checkbox', 'radio'].includes(el.type) && el.closest('label')) || el).getBoundingClientRect(),
      ])
      .filter(([, b]) => b.width < 43.5 || b.height < 43.5)
      .map(([k, b]) => `${k} ${Math.round(b.width)}x${Math.round(b.height)}`),
  );
const touchViews = [
  '#pages',
  '#swatch-pick',
  '#swatches',
  '#output',
  '#output-thermal',
  '#output-sheet',
  '#export-dialog',
  '#review-print',
  '#new-custom',
  '#proof',
];

try {
  // Every view opens at every size without errors, and its controls are named and reachable.
  for (const [name, width, height] of sizes) {
    const { context, page } = await open(name, width, height, width < 700);
    for (const [item, list] of Object.entries(views))
      for (const hash of list) {
        await go(page, hash);
        await page.waitForTimeout(150);
        const unnamed = await page.evaluate(() =>
          [...document.querySelectorAll('#mb-inspector button, #mb-inspector input, #mb-inspector select')]
            .filter((el) => el.offsetParent && el.type !== 'hidden')
            .filter(
              (el) =>
                !(el.getAttribute('aria-label') || el.textContent.trim() || el.closest('label') || el.labels?.length),
            )
            .map((el) => el.outerHTML.slice(0, 90)),
        );
        assert.deepEqual(unnamed, [], `${item} ${hash} at ${name} has unnamed controls`);
        const overflow = await page.evaluate(() => {
          const host = document.querySelector('#mb-inspector');
          const edge = host.getBoundingClientRect().right + 1;
          const out = [...host.querySelectorAll('.bar > *, .u-dialog, .u-dialog-foot > *')].filter(
            (el) => el.offsetParent && el.getBoundingClientRect().right > edge,
          );
          // Text that does not fit its button or row inside the new panels and dialogs.
          const clipped = [
            ...host.querySelectorAll(
              ':is(.u-output, .u-swatches, .u-swatch-edit, .u-pages-panel, .u-print-panel, .u-dialog, .new-form) :is(button, .spread, .check)',
            ),
          ].filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 1);
          return [...out, ...clipped].map(
            (el) => (el.dataset.do || el.className || el.tagName) + ' ' + el.textContent.trim().slice(0, 30),
          );
        });
        assert.deepEqual(overflow, [], `${item} ${hash} at ${name} overflows`);
        if (shots)
          await page.screenshot({
            path: join(shots, `${item}-${hash.slice(1)}-${width}x${height}.png`),
            fullPage: width < 700,
          });
      }
    await context.close();
    // Touch targets are at least 44 px on a coarse pointer: phones and touch tablets in both orientations.
    if (width <= 1024) {
      const touch = await open(name + ' touch', width, height, true);
      assert.ok(await touch.page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'coarse pointer');
      for (const hash of touchViews) {
        await go(touch.page, hash);
        assert.deepEqual(await smallTargets(touch.page), [], `small touch targets in ${hash} at ${name}`);
      }
      await touch.context.close();
    }
  }

  // Desktop interactions.
  const { context, page } = await open('interactions', 1440, 900);

  // U1: New by type sets the page size and a default output.
  await go(page, '#home');
  await click(page, 'utype-card');
  assert.equal(await page.locator('[data-do="utype-card"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('.u-tray').textContent(), /Print shop PDF|print shop/);
  await click(page, 'usize-square');
  assert.match(await visible(page, 'media').textContent(), /100 × 100 mm/);
  assert.match(await page.locator('.u-out-chip').textContent(), /Print shop PDF/);
  await visible(page, 'uexport').waitFor();
  assert.equal(await page.locator('[data-do=print]:visible').count(), 0);
  await go(page, '#home');
  await click(page, 'utype-sheet');
  await click(page, 'usize-l7160');
  assert.match(await visible(page, 'media').textContent(), /63.5 × 38.1 mm/);
  assert.match(await page.locator('.u-out-chip').textContent(), /Avery L7160 sheet/);
  await go(page, '#new-custom');
  await page.locator('[data-u=unit]').selectOption('in');
  await page.locator('[data-u=w]').fill('4');
  await page.locator('[data-u=h]').fill('6');
  await page.locator('[data-u=pages]').fill('2');
  await page.locator('[data-u=pages]').blur();
  await page.locator('[data-u=kind]').selectOption('thermal');
  await click(page, 'ucreate');
  assert.match(await visible(page, 'media').textContent(), /101.6 × 152.4 mm/);
  assert.match(await page.locator('.u-pagecount').textContent(), /Page 1 \/ 2/);
  assert.match(await page.locator('.u-out-chip').textContent(), /thermal/);

  // U2: reorder by keyboard and by pointer drag; paste keeps the position on another page.
  await go(page, '#pages');
  assert.deepEqual(await order(page), ['Front', 'Back', 'Sticker']);
  await page.locator('[data-upagebtn="1"]').focus();
  await page.keyboard.press('Alt+ArrowUp');
  assert.deepEqual(await order(page), ['Back', 'Front', 'Sticker']);
  assert.equal(await focusedPage(page), '0');
  assert.equal(await page.locator('[data-upagebtn="0"]').getAttribute('aria-current'), 'page');
  assert.match(await page.locator('[data-uannounce]').textContent(), /Back moved to position 1 of 3/);
  await page.keyboard.press('ArrowDown');
  assert.equal(await focusedPage(page), '1');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await order(page), ['Front', 'Back', 'Sticker']);
  const from = await page.locator('[data-upagebtn="2"]').boundingBox(),
    to = await page.locator('[data-upagebtn="0"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++)
    await page.mouse.move(
      from.x + from.width / 2,
      from.y + from.height / 2 + ((to.y + 8 - from.y - from.height / 2) * i) / 8,
    );
  await page.mouse.up();
  assert.deepEqual(await order(page), ['Sticker', 'Front', 'Back']);
  assert.equal(await page.locator('[data-upagebtn="0"]').getAttribute('aria-current'), 'page');
  assert.match(await visible(page, 'media').textContent(), /60 × 60 mm/);
  await visible(page, 'upagedown').focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(page), ['Front', 'Sticker', 'Back']);
  assert.equal(await focused(page), 'upagedown');
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(page), ['Front', 'Back', 'Sticker']);
  assert.equal(await visible(page, 'upagedown').getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(page), ['Front', 'Back', 'Sticker']);
  assert.equal(await focused(page), 'upagedown');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await order(page), ['Front', 'Sticker', 'Back']);
  await click(page, 'upagedup');
  assert.deepEqual(await order(page), ['Front', 'Sticker', 'Sticker copy', 'Back']);
  await click(page, 'upagedel');
  assert.deepEqual(await order(page), ['Front', 'Sticker', 'Back']);
  await click(page, 'upage-0');
  await click(page, 'edit');
  await page.locator('[data-layer="7"]').click();
  const before = await page.evaluate(() => document.querySelector('[data-layer="7"]').style.cssText);
  await page.keyboard.press('Control+c');
  // Paste onto the Back page, the same size as the Front.
  await click(page, 'upagego-next');
  await click(page, 'upagego-next');
  await page.waitForTimeout(100);
  const count = await page.locator('[data-layer]').count();
  await page.keyboard.press('Control+v');
  assert.equal(await page.locator('[data-layer]').count(), count + 1);
  assert.match(await page.locator('.u-pagecount').textContent(), /Page 3 \/ 3/);
  const pasted = await page.evaluate(() => [...document.querySelectorAll('[data-layer]')].at(-1).style.cssText);
  assert.equal(pasted.match(/left:[^;]+/)?.[0], before.match(/left:[^;]+/)?.[0], 'paste keeps the left edge');

  // U3: a fill picks a global swatch; editing the swatch changes every use; spots show their effect.
  await go(page, '#swatch-pick');
  await click(page, 'upick-sw_copper');
  assert.equal(await page.locator('[data-do="upick-sw_copper"]').getAttribute('aria-pressed'), 'true');
  await click(page, 'upickback');
  assert.match(await page.locator('[data-do=ufill]').textContent(), /Kiln copper/);
  await click(page, 'ufill');
  await click(page, 'uswatches');
  await click(page, 'uswatch-sw_copper');
  assert.match(await page.locator('.u-sw-hero').textContent(), /Used by 5 objects on 3 pages/);
  await page.locator('[data-u=swhex]').fill('#1F5FAD');
  await page.locator('[data-u=swhex]').blur();
  await click(page, 'uswatchback');
  assert.match(await page.locator('[data-do="uswatch-sw_copper"]').textContent(), /#1F5FAD/);
  await page.locator('[data-u=swatchout]').selectOption('o_roll');
  assert.match(await page.locator('[data-do="uswatch-sw_cut"]').textContent(), /Not printed/);
  assert.match(await page.locator('[data-do="uswatch-sw_copper"]').textContent(), /Dots, about \d+% black/);
  await click(page, 'uswatch-sw_fern');
  await page.locator('[data-u=swname]').press('Escape');
  assert.equal(await page.locator('[data-u=swname]').count(), 0);
  assert.equal(await focused(page), 'uswatch-sw_fern');
  await page.keyboard.press('Enter');
  await visible(page, 'uswatchdel').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-do="uswatch-sw_fern"]').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Swatches');
  await go(page, '#spot');
  assert.equal(await page.locator('[data-u=spotname]').inputValue(), 'CutContour');
  assert.match(await page.locator('.u-swatch-edit').textContent(), /Silhouette print and cutCut path/);

  // U4: create a profile and make it the default; panels follow the kind.
  await go(page, '#output');
  assert.equal(await page.locator('.u-prof-list li').count(), 4);
  await page.locator('[data-u=show11]').check();
  assert.equal(await page.locator('.u-prof-list li').count(), 5);
  await page.locator('[data-u=show11]').uncheck();
  await visible(page, 'uprofnew').focus();
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'ukind-thermal');
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'uprofnew');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-do="ukind-cut"]').count(), 0);
  assert.match(await page.locator('.u-output').textContent(), /Cutters arrive in release 1.1/);
  await click(page, 'ukind-thermal');
  await page.locator('[data-u=pname]').fill('Market roll');
  assert.equal(await page.locator('[data-u=density]').count(), 1);
  assert.equal(await page.locator('[data-u=dither]').count(), 1);
  assert.equal(await page.locator('[data-u=threshold]').count(), 1);
  assert.ok(await page.locator('[data-u=pdpi]').isDisabled());
  assert.equal(await page.locator('[data-change="umark-crop"]').count(), 0);
  await page.locator('[data-change=umakedefault]').check();
  await visible(page, 'uprofsave').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.u-prof-list li').count(), 5);
  assert.match(await page.locator('.u-prof.chosen').textContent(), /Market rollDefault/);
  assert.match(await focused(page), /^uprofile-o_/);
  await click(page, 'uprofile-o_shop');
  await click(page, 'uprofedit');
  assert.equal(await page.locator('[data-change="umark-crop"]').count(), 1);
  assert.equal(await page.locator('[data-u=density]').count(), 0);
  // Dithering belongs to every black and white output, not only thermal (S1).
  assert.equal(await page.locator('[data-u=dither]').count(), 0);
  await page.locator('[data-u=space]').selectOption('mono');
  assert.equal(await page.locator('[data-u=dither]').count(), 1);
  await page.locator('[data-u=pname]').press('Escape');
  assert.equal(await focused(page), 'uprofile-o_shop');
  await page.locator('[data-u=route]').selectOption('Cloud print');
  assert.match(await page.locator('.u-device').textContent(), /never names a printer/);
  await click(page, 'uoutputclose');
  assert.match(await page.locator('.u-out-chip').textContent(), /Market roll/);
  assert.match(await page.locator('.u-outsec').textContent(), /Density.*Dithering/);

  // U4: a label sheet prints exactly one page, the size of its slots (D5).
  await go(page, '#output-sheet');
  assert.deepEqual(
    await page.locator('[data-u=pg1]').evaluateAll((x) => x.map((r) => [r.value, r.checked, r.disabled])),
    [
      ['p_front', false, true],
      ['p_back', false, true],
      ['p_sticker', true, false],
    ],
  );
  await page.locator('[data-u=sheet]').selectOption('l7160');
  assert.match(await page.locator('.u-pagechecks [role=alert]').textContent(), /No page is 63.5 × 38.1 mm/);
  assert.ok(await visible(page, 'uprofsave').isDisabled());
  await page.locator('[data-u=sheet]').selectOption('a4n60');
  assert.ok(!(await visible(page, 'uprofsave').isDisabled()));
  await go(page, '#new-sheet');
  assert.ok(await page.locator('[data-u=pages]').isDisabled());
  await page.locator('[data-u=w]').fill('70');
  await page.locator('[data-u=w]').blur();
  assert.ok(await visible(page, 'ucreate').isDisabled());
  assert.match(await page.locator('.new-form .footnote').textContent(), /slots are 63.5 × 38.1 mm/);
  await page.locator('[data-u=kind]').selectOption('pdf');
  assert.ok(!(await page.locator('[data-u=pages]').isDisabled()));
  await page.locator('[data-u=unit]').selectOption('in');
  assert.match(await page.locator('.new-form').textContent(), /Bleed \(in\)/);

  // U4: a converted label names no printer model, so its resolution is set here (E1-17).
  await go(page, '#output-converted');
  assert.equal(await page.locator('[data-u=model]').inputValue(), '');
  assert.equal(await page.locator('[data-u=pdpi]').inputValue(), '203');
  assert.ok(!(await page.locator('[data-u=pdpi]').isDisabled()));
  assert.equal(await page.locator('[data-u=density]').count(), 0);
  await page.locator('[data-u=pdpi]').fill('300');
  await page.locator('[data-u=pdpi]').blur();
  await page.locator('[data-u=model]').selectOption('m200');
  assert.equal(await page.locator('[data-u=pdpi]').inputValue(), '203');
  assert.ok(await page.locator('[data-u=pdpi]').isDisabled());

  // U5: one export dialog; switching formats changes options, not how pages are chosen.
  await go(page, '#pages');
  await visible(page, 'uexport').focus();
  await page.keyboard.press('Enter');
  assert.ok(await inDialog(page), 'focus moves into the export dialog');
  assert.equal(await focused(page), 'eformat');
  await page.locator('.u-dialog-foot [data-do=uexpclose]').click();
  assert.equal(await focused(page), 'uexport');
  await page.keyboard.press('Enter');
  await page.locator('[data-do="uexp-pages.all"]').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-do="uexp-pages.current"]').getAttribute('aria-checked'), 'true');
  assert.equal(await focused(page), 'uexp-pages.current');
  assert.equal(await page.locator('[data-do="uexp-pages.all"]').getAttribute('tabindex'), '-1');
  await page.mouse.click(8, 450);
  assert.equal(await page.locator('.u-dialog').count(), 0);
  assert.equal(await focused(page), 'uexport');
  await go(page, '#export-dialog');
  const dialog = page.locator('.u-dialog');
  assert.match(await dialog.locator('.u-total').textContent(), /3 pages in one PDF/);
  assert.equal(await dialog.locator('[data-u="eopt-marks"]').count(), 1);
  await dialog.locator('[data-u=eformat]').selectOption('png');
  assert.equal(await dialog.locator('[data-u="eopt-marks"]').count(), 0);
  assert.equal(await dialog.locator('[data-u="eopt-dpi"]').count(), 1);
  assert.match(await dialog.locator('.u-total').textContent(), /3 PNG files in a zip/);
  await click(page, 'uexp-pages.range');
  await dialog.locator('[data-u=erange]').fill('1-2');
  await dialog.locator('[data-u=erange]').blur();
  assert.match(await dialog.locator('.u-total').textContent(), /2 PNG files in a zip/);
  await dialog.locator('[data-u=erange]').fill('5');
  assert.ok(await visible(page, 'uexpgo').isDisabled());
  await dialog.locator('[data-u=erange]').fill('2');
  await dialog.locator('[data-u=erange]').blur();
  await dialog.locator('[data-u=eformat]').selectOption('svg');
  assert.equal(await dialog.locator('[data-u="eopt-text"]').count(), 1);
  assert.equal(await dialog.locator('[aria-label=Pages] [aria-checked=true]').textContent(), 'Range');
  await dialog.locator('[data-u=eformat]').selectOption('mbs');
  assert.equal(await dialog.locator('.u-what').count(), 0);
  assert.match(await dialog.locator('.file-stem').textContent(), /\.mbs$/);
  await dialog.locator('[data-u=eformat]').selectOption('pdf');
  await click(page, 'uexpgo');
  assert.match(await dialog.locator('.note.good').textContent(), /Open studio leaflet\.pdf/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.u-dialog').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.do), 'uexport');
  await go(page, '#review-print');
  assert.deepEqual(await page.locator('[role=radiogroup] .u-prof-text strong').allTextContents(), [
    'M110S thermal',
    'A4 price tags',
    'Label PDF',
  ]);
  assert.match(await visible(page, 'uprintgo').textContent(), /Print 5 labels/);
  await page.locator('[data-do="utarget-o_m110"]').focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('[data-do="utarget-o_a4"]').getAttribute('aria-checked'), 'true');
  assert.equal(await focused(page), 'utarget-o_a4');
  await click(page, 'uslot-more');
  assert.match(await page.locator('.u-target-set').textContent(), /First slot.*2/);
  await page.locator('[data-u=show11]').check();
  assert.ok(await page.locator('[data-do="utarget-cutter"]').isVisible());
  assert.equal(await page.locator('[data-do=ureviewtab-export]').getAttribute('aria-haspopup'), 'dialog');
  await visible(page, 'ureviewtab-export').focus();
  await page.keyboard.press('Enter');
  assert.ok(await inDialog(page));
  assert.match(await page.locator('.u-dialog .u-what').textContent(), /Selected 5/);
  await page.keyboard.press('Escape');
  assert.equal(await focused(page), 'ureviewtab-export');

  // U6: proofs show the output; the import notice lists what is kept, changed and left out.
  await go(page, '#proof-thermal');
  const levels = await page.evaluate(() => {
    const c = document.querySelector('.u-proof-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const seen = new Set();
    for (let i = 0; i < d.length; i += 4) seen.add(d[i]);
    return [...seen].sort((a, b) => a - b);
  });
  assert.deepEqual(levels, [0, 255]);
  await go(page, '#proof-cut');
  assert.match(await page.locator('.u-changes').textContent(), /CutContour: drawn as the cut path/);
  await page.locator('[data-u=proofout]').selectOption('o_roll');
  assert.match(await page.locator('.u-changes').textContent(), /CutContour: not printed/);
  await click(page, 'uproofoff');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.do), 'uproofon');
  await go(page, '#proof-cut');
  await page.locator('[data-u=proofout]').selectOption('o_cut');
  await go(page, '#proof');
  assert.ok(!(await page.locator('[data-u=proofout] option').allTextContents()).includes('Silhouette print and cut'));
  await go(page, '#import-pdf');
  assert.ok(await inDialog(page));
  await page.locator('.u-dialog-foot [data-do=ufidclose]').click();
  assert.equal(await focused(page), 'uopen');
  await go(page, '#import-pdf');
  assert.match(await page.locator('.u-fidelity').textContent(), /Stays editable.*Changes.*Is left out/);
  await click(page, 'ufid-pptx');
  assert.match(await page.locator('.u-fidelity').textContent(), /Animations and transitions/);
  await click(page, 'ufidgo');
  assert.match(await page.locator('.bar .doc').textContent(), /workshop-slides/);
  await go(page, '#import-svg');
  assert.match(await page.locator('.u-dialog-head').textContent(), /Place badge\.svg/);
  await context.close();

  // U2 on a phone: drag a page by its grip with touch.
  const phone = await open('touch', 390, 844, true);
  await go(phone.page, '#pages');
  const grip = await phone.page.locator('[data-ugrip="0"]').boundingBox(),
    last = await phone.page.locator('[data-upage="2"]').boundingBox();
  const cdp = await phone.context.newCDPSession(phone.page);
  const at = (x, y) => [{ x, y }];
  const x0 = grip.x + grip.width / 2,
    y0 = grip.y + grip.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x0, y0) });
  for (let i = 1; i <= 10; i++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(x0 + ((last.x + last.width - 6 - x0) * i) / 10, y0 + 30),
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.deepEqual(await order(phone.page), ['Back', 'Sticker', 'Front']);
  // A vertical swipe that starts on a thumbnail still scrolls the page.
  await phone.page.evaluate(() => scrollTo(0, 0));
  const thumb = await phone.page.locator('[data-upagebtn="0"]').boundingBox();
  const tx = thumb.x + thumb.width / 2,
    ty = thumb.y + thumb.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(tx, ty) });
  for (let i = 1; i <= 12; i++)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(tx, ty - (200 * i) / 12) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await phone.page.waitForTimeout(400);
  assert.ok((await phone.page.evaluate(() => scrollY)) > 50, 'a vertical swipe on a thumbnail scrolls the page');
  assert.deepEqual(await order(phone.page), ['Back', 'Sticker', 'Front']);
  await phone.context.close();

  assert.deepEqual(errors, []);
  console.log(
    `Verified ${Object.values(views).flat().length} U1 to U6 views at ${sizes.length} sizes, touch targets on phones and touch tablets, Home by type, page reorder by keyboard, mouse and touch, scrolling over the page strip, swatches, profiles, one page per label sheet, converted thermal profiles, focus in and out of dialogs and panels, the export dialog, print targets, proofs and the import notice.`,
  );
} finally {
  await browser.close();
}
