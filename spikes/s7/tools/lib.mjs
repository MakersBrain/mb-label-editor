// SPDX-License-Identifier: AGPL-3.0-or-later
/** Shared by the runners: the servers, the browsers and the summaries. */
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright-core';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = Number(process.env.PORT ?? 47101);
export const DRIVE_PORT = Number(process.env.DRIVE_PORT ?? 47102);
export const PAGE = `http://127.0.0.1:${PORT}/bench/`;
export const DRIVE = `${process.env.DRIVE_TLS === '0' ? 'http' : 'https'}://localhost:${DRIVE_PORT}`;
export const TOKEN = 'spike-s7-token';
export const load = () => loadavg()[0].toFixed(2);

export async function startServers() {
  const child = spawn(process.execPath, [resolve(root, 'tools/serve.mjs')], {
    env: { ...process.env, PORT: String(PORT), DRIVE_PORT: String(DRIVE_PORT) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  process.on('exit', () => child.kill());
  await new Promise((resolveReady) => {
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      if (text.includes('drive server')) resolveReady();
    });
  });
  return () => child.kill();
}

export async function control(settings) {
  const response = await fetch(`http://127.0.0.1:${PORT}/control`, { method: 'POST', body: JSON.stringify(settings) });
  return response.json();
}
export async function controlLog() {
  return (await fetch(`http://127.0.0.1:${PORT}/control`)).json();
}

const engines = { chromium, firefox, webkit };
export async function launch(name) {
  return engines[name].launch();
}

/**
 * PERSISTENT=1: every bench page gets its own on-disk profile (launchPersistentContext) instead of a fresh browser
 * context. A fresh context is off the record: Chromium keeps its IndexedDB and origin private file system in memory,
 * so writes there measure memory, not disk.
 */
export const PERSISTENT = process.env.PERSISTENT === '1';
let profiles = 0;

/** A fresh context and page on the bench, the package picked, CPU throttled (Chromium only). */
export async function benchPage(browser, name, { packagePath, rate = 1 } = {}) {
  let context;
  if (PERSISTENT) {
    const dir = resolve(root, `out/profiles/${name}-${process.pid}-${profiles++}`);
    rmSync(dir, { recursive: true, force: true });
    context = await browser.browserType().launchPersistentContext(dir, { ignoreHTTPSErrors: true });
    context.on('close', () => {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {
        // Left for the next run's rmSync of out/profiles.
      }
    });
  } else context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(PAGE);
  await page.waitForFunction(() => document.title === 'ready');
  if (packagePath) await page.setInputFiles('#pick', packagePath);
  if (name === 'chromium' && rate !== 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  }
  return { context, page };
}

export function summary(values) {
  const sorted = values.filter((v) => typeof v === 'number').sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const median = sorted[Math.floor(sorted.length / 2)];
  return { median: +median.toFixed(1), min: +sorted[0].toFixed(1), max: +sorted.at(-1).toFixed(1) };
}

export function versions(browser, name) {
  return `${name} ${browser.version()}`;
}
