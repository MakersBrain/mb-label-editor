<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Engine worker browser checks

The editor runs the label engine in a worker (`apps/pwa/src/app/engine-worker.ts`).
The worker compiles the Studio WebAssembly module and posts it to the page in
its `ready` message, and the page instantiates it as its inline host. Where
`ready` carries no module, the page has no inline host; it never compiles the
Studio module. The page compiles the small printer module itself. This page
records how the worker behaves in each browser engine the
editor supports. It also gives the manual check for Safari on iPhone and iPad.

Use it when Playwright is upgraded, when the worker host changes, and before a
release that changes the engine.

## Automated checks

`tests/browser/engine-worker.spec.ts` runs in four Playwright projects:

| Project | What it runs | Where |
| --- | --- | --- |
| `chromium` | The whole browser suite | CI browser shards; locally |
| `chromium-module-withheld` | This spec, with `ready` stripped of its module | CI browser shards; locally |
| `firefox` | This spec | CI `engines` job; `npm run test:engines` |
| `webkit` | This spec | CI `engines` job; `npm run test:engines` |

Playwright defines the `firefox` and `webkit` projects only when
`PLAYWRIGHT_ALL_ENGINES=1`. The dev shell's Firefox and WebKit builds do not
speak the protocol of the Playwright version mb-studio pins (spike S3,
`docs/spikes/s3-wasm-size.md`). To run them locally, use the Playwright image
pinned to that version:

```sh
npm run build
npm run test:engines
```

Playwright starts the dev server inside the container on port 4561, because a
running Studio may hold the usual port 4173. Choose another free port with
`PLAYWRIGHT_PORT=4562 npm run test:engines`. Rebuild before each run: the
offline and policy tests serve `apps/pwa/dist` as it was last built.

The script mounts the parent directory at its own path, as
`npm run test:visual` does. Your sibling checkouts (`mb-printer-sdk`,
`mb-studio-sdk`, `mb-ui`) must be real directories inside that parent, not
links that point outside it. The spec reads the equivalence fixture from
`mb-studio-sdk`.

In every engine the spec checks that:

- the worker answers `ready`, and whether `ready` carries the module;
- the equivalence fixture renders to the same bytes through the worker as on
  the page;
- a cancelled call that is still in the worker's queue rejects. The worker
  answers `engine.cancelled` and never runs the call. The page rejects with
  an `AbortError` whose message is the message of `engine.cancelled`, as
  `worker-sdk.ts` maps it;
- the worker loads the PDF module (story E2-38) on the first PDF import and not
  before, and the page itself requests none of it;
- the release build still renders after one online start, with its server
  stopped;
- the release build runs its engine under the Content-Security-Policy below.

The release build is `apps/pwa/dist`, built by `npm run build`. The tests serve
it from their own server (`tests/browser/release-server.ts`), so the build has
its service worker and engine precache.

The offline test stops the server and sets the browser context offline. In
WebKit it only stops the server. Playwright's WebKit fails every navigation while
the context is offline, even one the service worker answers.

## Results

Recorded on 2026-12-24 with Playwright 1.62.1. Chromium is the dev shell's
Chromium 156. Firefox 153.0 and WebKit 26.5 are the builds in
`mcr.microsoft.com/playwright:v1.62.1-noble`.

| Check | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| `ready` carries the module | yes | yes | yes |
| Equivalence fixture, same bytes | pass | pass | pass |
| Queued call cancelled with `engine.cancelled` | pass | pass | pass |
| Serves offline after one online start | pass | pass | pass (server stopped only) |
| Runs under the policy below | pass | pass | pass |
| The worker fails to start without `'wasm-unsafe-eval'` | yes | yes | yes |
| A crashed worker is replaced (E2-32) | pass | pass | pass |
| The rest of the spec | pass | pass | pass |

With the module withheld in Chromium, the page compiles the module itself. The
whole spec passes on that path too.

In Firefox the engine is slower. The resource test (E2-31) exports 100 labels
twice; it took two minutes in Firefox on a 24-core host, and about 20 s in WebKit.
The `firefox` project therefore has a 150-second test timeout, which that slow
test triples, so it holds on CI's 4-vCPU runner too, where both engines run at
once. The spec took 2.7 to 3.5 minutes in Firefox and WebKit together, one
worker each.

### When the worker stops

The page replaces a worker that stops (story E2-32) when the worker reports its
death: an `error` event, or an `engine.crashed` answer after its module trapped.
A worker that stops without either leaves the calls pending there unanswered.
A probe with a small worker in each engine found the same behaviour in all
three:

| How the worker stops | Chromium | Firefox | WebKit |
| --- | --- | --- | --- |
| Throws an error it does not catch | `error` event | `error` event | `error` event |
| Its module traps outside a promise | `error` event | `error` event | `error` event |
| Closes itself (`self.close()`) | nothing | nothing | nothing |

So no engine stops the engine worker silently on an error. A worker that
closes itself, or that the browser stops for another reason such as memory,
remains the known gap. The probe did not try memory exhaustion.

An unhandled promise rejection, and a trap inside a promise, fire nothing in
any engine either. They do not stop the worker. `serveEngine` catches a trap
itself and answers `engine.crashed`.

WebKit drops an event dispatched on a worker after `terminate()`. The crash
test's hook (`crashOn` in `apps/pwa/src/app/printer-sdk.ts`) therefore
dispatches its `error` event before it terminates the worker.

## Content-Security-Policy

mb-studio sets no Content-Security-Policy today. The editor and its engine run
under this policy:

```text
script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'
```

- `script-src 'self'`: the release build loads its scripts from its own origin.
  `index.html` has no inline script.
- `'wasm-unsafe-eval'`: the engine worker compiles the Studio module, and the
  page compiles the printer module. Without this keyword the worker fails to
  start, and the test checks that it does.
- `worker-src 'self'`: the engine worker and the data readers' workers are
  scripts of the build.

The server sends the policy with every response, the worker script included,
because a worker follows the policy delivered with its own script.

The test covers the editor and its engine. It does not cover these:

- **Google Drive.** A build with Drive configured loads
  `https://accounts.google.com/gsi/client` and `https://apis.google.com/js/api.js`
  (`apps/pwa/src/integrations/google-drive/google.ts`). It needs both origins
  in `script-src`.
- **The data readers.** They compile WebAssembly in their workers (SQLite,
  DuckDB), which `'wasm-unsafe-eval'` allows. No test opens a data file under
  the policy.

## Manual check: Safari on iPhone and iPad

Playwright's WebKit runs on Linux. It approximates Safari, but it does not
match Safari on iOS and iPadOS. This check needs an iPhone or iPad, and is a
manual step, not a CI check.

The check is optional. The owner waived it for story E2-33 on 2026-12-24, so
it is not part of that story's acceptance. The steps stay here for a later
check, for example before a release that changes the worker host.

### Before you start

1. Use a staging or production deployment over HTTPS. A service worker needs a
   secure origin, and the device cannot use the developer's `localhost`.
2. Update the device to the iOS or iPadOS release you support.
3. In **Settings > Apps > Safari > Advanced**, turn on **Web Inspector** if you
   want to read the console from a Mac. This step is optional.
4. In Safari, open **Settings > Apps > Safari > Advanced > Website Data** and
   delete the data of the deployment's site, so that the first visit installs
   the service worker afresh.

### Steps

1. Open the editor in Safari. Wait for the footer to show the SDK version
   (`sdk-` and a number). It must not stay at `sdk-loading`.
2. Choose a model in the toolbar's **Printer model** list. Then choose
   **Thermal preview** above the canvas. The preview appears.
3. Add a text element and type a few characters. The preview follows each
   change, and the page stays responsive while you type.
4. In the **File** menu, choose **Export PNG**, then **Export PDF**. Each file
   downloads and opens in Files or Quick Look with the label as drawn.
5. In the **Print** menu, choose **Label sheet…**. Set **Label sheet** to
   **Custom grid…** and choose **Export sheet PDF**. The status line shows
   "Sheet PDF built in N ms." and the PDF downloads.
6. Choose **Open print PDF**. The PDF opens in Safari. Choose **Share >
   Print**: the print preview shows the labels.
7. Close the tab. Turn on **Airplane Mode** and turn Wi-Fi off.
8. Open the editor again from the same address. The editor loads, the footer
   shows the SDK version, and **Thermal preview** renders the label.
9. Optional, with Web Inspector on a Mac: in the console, no message reports a
   failed worker start or a Content-Security-Policy violation.
10. Turn Airplane Mode off. In Safari, choose **Share > Add to Home Screen**.
    Open the app from its icon and repeat steps 1 to 8, closing the app instead
    of the tab and reopening it from its icon. A Home Screen app has its own
    storage and service worker.

### Record

Copy this record into the pull request or release notes:

- date and person;
- device model, and iOS or iPadOS version;
- deployment URL and Studio commit (the footer's `tag-…`);
- result of each step: pass / fail, with a screenshot of any failure.

The check passes when every step passes on one iPhone or iPad.
