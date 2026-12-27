<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S7: the zip package, lazy reads from disk and from Drive

Plan 10.3, S7: which library reads and writes the `.mbs` package, how fast a 50 MB package opens lazily from disk
and from Drive, and what saving costs. The decision record is `docs/spikes/s7-zip-package.md` on `main`. This folder
is not part of the product build: it has its own `package.json`, its own Cargo workspace (`rust/`) and writes only to
`out/` (ignored by git). The measurements quoted in the record are in `evidence/`.

## What is here

- `src/package-reader.ts`: a lazy reader that follows `mb-studio-sdk/schema/studio-package.md` (steps 1 to 9, rules
  P1 to P18, the limits) over a `ByteSource`: the central directory first, then one entry at a time. It is held to the
  reference reader's 83 fixture rows (`tools/conformance-node.mjs`, `run-probes.mjs`). `inflate-fflate.ts` swaps
  `DecompressionStream` for fflate's `Inflate`.
- `src/source.ts`: byte sources: `BlobSource` (`File` and `Blob.slice`), `BytesSource` (memory), `HttpRangeSource`
  (`fetch` with `Range`, refuses anything but 206).
- `src/package-writer.ts`: a writer that composes the new package as a `Blob` of header buffers and slices of the
  opened file, so unchanged entries are copied without being read or inflated (P19's order and storage).
- `src/first-page.ts`: time to first page: steps 1 to 5, the mimetype, `document.json` with the v6 validation, and
  the resources of page 1 checked (CRC-32, SHA-256).
- `src/bench.ts`, `bench/index.html`, `src/bench-worker.ts`: the browser side, as `window.s7`.
- `rust/`: the Studio module (`mb-studio-wasm`, unchanged) built alone (`wasm-base`), with the zip crate
  (`wasm-zip`), with rc-zip (`wasm-rczip`) and with the SDK's reference reader (`wasm-ref`); `check/` runs the
  reference reader natively over packages (`s7-check`).
- `tools/`: generators, runners and servers (below). `tools/serve.mjs` is the page server and a Drive-like media
  server (another origin, HTTP/2 over TLS, CORS as Drive answered on 2026-12-26, simulated round trip and bandwidth).
- `drive-check/`: the page the product owner runs against the real Drive with their own token.

## Setup

The clones sit side by side: `mb-studio` (this branch) and `mb-studio-sdk` at the commit in
`.github/studio-sdk-ref` (16d268b). The SDK's `scripts/build_wasm_packages.sh` installs wasm-bindgen 0.2.127 into
`mb-studio-sdk/.tools/wasm-bindgen`; `tools/build-wasm.sh` uses that copy (or `WASM_BINDGEN`).

Every tool runs in the shared dev shells: `tools/web.sh <command>` (Node 22, Playwright's browsers) and
`tools/rust.sh <command>` (Rust 1.98.0 first on `PATH`, `cargo reapi`, binaryen 129). The spike pins
`playwright-core` 1.59.1 because it drives the browser builds the web shell carries (chromium-1217, firefox-1511,
webkit-2272); the repository's `npm run test:engines` needs Docker.

```sh
cd spikes/s7
tools/web.sh npm ci
tools/rust.sh sh ../tools/build-wasm.sh base zip ref rczip      # out/wasm/<variant>/
tools/rust.sh cargo reapi -- build --release -p s7-check
tools/web.sh npm run table                                       # out/contract-table.json
tools/web.sh npm run generate                                    # out/package-20p.mbs, out/package-1004.mbs
tools/web.sh npm run build                                       # out/bench/
```

## Measurements

Each command prints JSON lines; the file named is where `evidence/` keeps them. Ports: 47101 (pages), 47102 (the
Drive-like server); the side runs use 47111 to 47116. The servers start and stop with each runner.

| Command | Evidence |
| --- | --- |
| `tools/web.sh npm run conformance` | `conformance-node.jsonl` |
| `tools/web.sh npm run sizes` | `sizes.jsonl` |
| `tools/web.sh npm run memory` (writes `out/node-saved-*.mbs`) | `node-memory.jsonl` |
| `rust/target/release/s7-check out/package-20p.mbs out/package-1004.mbs out/node-saved-*.mbs` | `reference-check.jsonl` |
| `tools/web.sh node tools/run-open.mjs chromium 1,4,6 5` | `open-chromium.jsonl` |
| `tools/web.sh node tools/run-open.mjs firefox,webkit 1 5` | `open-firefox-webkit.jsonl` |
| `PERSISTENT=1 tools/web.sh node tools/run-open.mjs chromium 1,4,6 5 lazy-opfs,lazy-file` | `open-persistent-chromium.jsonl` |
| `PERSISTENT=1 tools/web.sh node tools/run-open.mjs firefox 1 5 lazy-opfs,lazy-file` | `open-persistent-firefox.jsonl` |
| `tools/web.sh node tools/run-probes.mjs chromium,firefox,webkit` | `probes.jsonl` |
| `PERSISTENT=1 tools/web.sh node tools/run-probes.mjs chromium,firefox,webkit` | `probes-persistent.jsonl` |
| `PERSISTENT=1 tools/web.sh node tools/run-save.mjs chromium 1,4,6 5` | `save-chromium.jsonl` |
| `PERSISTENT=1 tools/web.sh node tools/run-save.mjs firefox,webkit 1 5` | `save-firefox-webkit.jsonl` |
| `tools/web.sh node tools/run-save.mjs chromium 1,4,6 5` (off the record, an earlier build of the bench) | `save-chromium-offrecord.jsonl` |
| `tools/web.sh node tools/run-save.mjs firefox,webkit 1 5` (off the record, an earlier build of the bench) | `save-firefox-webkit-offrecord.jsonl` |
| `tools/web.sh node tools/run-drive.mjs chromium 3 whole` | `drive-chromium.jsonl` |
| the same, before the cache modes were per browser (stopped) | `drive-chromium-cache-default-partial.jsonl` |
| `tools/web.sh node tools/run-drive.mjs firefox,webkit 1` | `drive-firefox-webkit.jsonl` |
| `PORT=47111 DRIVE_PORT=47112 tools/web.sh node tools/run-preflight.mjs chromium,firefox,webkit` (and `PORT=47113 DRIVE_PORT=47114 DRIVE_TLS=0`) | `preflight-cache.jsonl` |
| `PORT=47115 DRIVE_PORT=47116 [MEDIA_CACHE_CONTROL=...] tools/web.sh node tools/run-parallel.mjs chromium,firefox,webkit` | `parallel-ranges.jsonl` |
| `tools/web.sh node tools/library-fixtures.mjs` | `library-fixtures.jsonl` |
| `PORT=47111 DRIVE_PORT=47112 MEDIA_CACHE_CONTROL='private, max-age=0' tools/web.sh node tools/run-drive-check-mock.mjs` | `drive-check-mock.json` |
| `tools/web.sh sh tools/drive-cors-probe.sh` | `drive-cors-probe.txt` |

`evidence/gen-package.json` is the generator's report, `build-wasm.txt` the module sizes as built and
`crate-trees.txt` the Rust crates each zip library pulls in, with their licences.

`PERSISTENT=1` gives every page its own on-disk profile. A fresh Playwright context is off the record: Chromium keeps
its IndexedDB and origin private file system in memory there, so writes measure memory, not disk.

## Real Drive (the product owner)

The Drive-like server copies the headers Drive sent to a browser origin without a token. What Drive sends with a
valid token, a 206 included, only a real token shows. The check uploads the package itself, so the narrow
`drive.file` scope is enough.

1. Generate and build as above, then `tools/web.sh node tools/serve.mjs`.
2. Get an access token for Drive API v3 with the scope `https://www.googleapis.com/auth/drive.file`, for example in
   the OAuth 2.0 Playground (https://developers.google.com/oauthplayground): step 1, enter the scope, authorise;
   step 2, exchange the code; copy the access token (it lasts an hour).
3. Open `http://127.0.0.1:47101/drive-check/` in Chrome (then Firefox, and Safari on a Mac if possible), paste the
   token, leave the file ID empty and pick `out/package-20p.mbs`. The page uploads it (resumable upload, about
   50 MB), then reads it with ranges. To run again without uploading, paste the `upload.id` from the result as the
   file ID. Tick "Also time one download of the whole file" once.
4. Save the result as `evidence/drive-real-<browser>.json`. Delete `s7-check-package-20p.mbs` from Drive afterwards.
5. On a phone, the page must be a secure context (`crypto.subtle`). Android: connect the phone by USB with USB
   debugging on, run `adb reverse tcp:47101 tcp:47101` (adb from the web shell or Android's platform tools) and open
   `http://localhost:47101/drive-check/` in Chrome on the phone. iPhone, or Android without adb:
   `HOST=0.0.0.0 PAGE_TLS=1 tools/web.sh node tools/serve.mjs`, open
   `https://<computer's LAN address>:47101/drive-check/` on the phone (same network), accept the warning about the
   self-signed certificate, and paste a token there. The phone needs the package file to upload, or the file ID of
   the one uploaded from the computer.

The token stays in the page and goes only to `https://www.googleapis.com`. The check passes when `rangeFirst100`
and `rangeRevision` answer 206 with 100 bytes, `parallel8` answers 206 eight times, `uploadSession.locationReadable` is
true and the `lazyOpen*` runs finish without an error. Record whether `contentRangeReadable` is true (the design
does not need it), the `cache-control` the media responses carry, and the times of the `parallel8*` runs: Chromium
queued same-URL range requests behind its HTTP cache with `default` and `no-cache` against the mock.
