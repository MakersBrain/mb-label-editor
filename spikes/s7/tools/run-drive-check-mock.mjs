// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Runs the real-Drive check page (drive-check/) against the spike's mock instead of Drive, to test the page itself.
 *   PORT=47111 DRIVE_PORT=47112 node tools/run-drive-check-mock.mjs > evidence/drive-check-mock.json
 */
import { DRIVE, PORT, TOKEN, control, launch, startServers } from './lib.mjs';

const stop = await startServers();
try {
  const browser = await launch('chromium');
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await control({ rttMs: 80, downBps: 20e6 });
  await page.goto(`http://127.0.0.1:${PORT}/drive-check/?api=${encodeURIComponent(DRIVE)}`);
  await page.fill('#token', TOKEN);
  await page.fill('#file-id', 'pkg20');
  await page.click('#run');
  await page.waitForFunction(() => /"(done|error)"/.test(document.getElementById('out').textContent), null, {
    timeout: 120000,
  });
  console.log(await page.textContent('#out'));
  await browser.close();
} finally {
  stop();
}
