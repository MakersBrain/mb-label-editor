// Run from the project root in the web shell. Read the local paths from stdin.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

// A provider sync can run --classify against a download directory. Keep
// all provider paths for duplicate files and measure each distinct file once.
const directory = process.argv[2] === '--classify' ? resolve(process.argv[3]) : null;
const paths = directory ? {} : JSON.parse(readFileSync(0, 'utf8'));
const aliases = {};
if (directory) {
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ttf|otf|woff2?)$/i.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const key = createHash('sha256').update(readFileSync(file)).digest('hex');
    (aliases[key] ??= []).push(relative(directory, file));
    paths[key] ??= file;
  }
}
const browser = await chromium.launch({
  executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
});
try {
  const page = await browser.newPage();
  if (directory) {
    await page.goto(pathToFileURL(resolve('dist/concepts/font-catalog/index.html')).href);
    await page.locator('#import:enabled').waitFor();
    await page.evaluate(() => (document.querySelector('#files').onchange = null));
  } else {
    await page.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<input type="file" multiple>' }),
    );
  }
  const records = {};
  const files = Object.values(paths);
  while (files.length) {
    const batch = [];
    let size = 0;
    while (files.length && batch.length < 64 && size < 24 * 1024 * 1024) {
      const file = files.pop();
      size += statSync(file).size;
      batch.push(file);
    }
    if (!directory) {
      await page.goto('http://localhost/');
      await page.addScriptTag({ path: 'integrations/asset-catalog/font-similarity.js' });
    }
    await page.locator('input[type=file]').setInputFiles(batch);
    const samples = await page.evaluate(async (classifying) => {
      const result = [];
      for (const file of document.querySelector('input[type=file]').files) {
        const meta = await fontSimilarity.inspect(file);
        if (classifying) {
          const { sha256, style, traits, uses, origin, nearest, name } = classify(meta, file.name);
          result.push({ sha256, name, style, traits, uses, origin, nearest, chromium: meta.chromium });
        } else result.push(meta);
      }
      return result;
    }, Boolean(directory));
    for (const { sha256, ...sample } of samples) {
      if (!paths[sha256] || records[sha256]) throw Error('Unexpected or duplicate font ' + sha256);
      records[sha256] = directory ? { ...sample, files: aliases[sha256] } : sample;
    }
  }
  if (Object.keys(records).length !== Object.keys(paths).length) throw Error('Incomplete browser check');
  console.log(JSON.stringify({ version: browser.version(), records }));
} finally {
  await browser.close();
}
