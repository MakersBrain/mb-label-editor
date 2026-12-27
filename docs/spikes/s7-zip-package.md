<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S7: the zip package, lazy reads from disk and from Drive

Decision record for spike S7 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s7-zip-package` of `mb-studio`, commit `40220cc`, folder `spikes/s7/`
(its own `package.json` and Cargo workspace, outside the product build), with
logs in `spikes/s7/evidence/` and the commands in `spikes/s7/README.md`. It
builds the Studio module from mb-studio-sdk `16d268b`, the commit in
`.github/studio-sdk-ref`, and reads the package contract,
`schema/studio-package.md`, and its fixtures from there. The test packages
(50 MB of generated JPEGs) are not committed; `npm run generate` writes them
again. Run on 2026-12-26 (UTC) on a 24-thread desktop (i7-13700K) shared with
other work; each log line carries the load average.

## Question

Zip package: fflate in TypeScript or the zip crate in WASM. Reading parts of a
Drive file with HTTP range requests. Done when a 50 MB package is opened
lazily from disk and from Drive. The spike was also asked for: the added bytes
and where they land, lazy reading, write speed and peak memory, licence and
maintenance, the fit with the engine worker and its resource store; time to
first page from disk (input `File`, File System Access) with and without CPU
throttling; whether Drive v3 honours `Range` from a browser with a bearer
token, and the round trips of a lazy open; X6's limits and which library
enforces them before inflating; and what saving costs, next to autosave under
100 ms and saving to Drive.

## Answer

Read and write the package **in TypeScript in the engine worker, with no zip
library**: a lazy reader over a byte source (`Blob.slice` of the opened `File`,
or `fetch` with `Range` for Drive) that makes the contract's checks itself and
inflates its two deflated entries, `document.json` and `meta.json`, with the
browser's `DecompressionStream('deflate-raw')`; SHA-256 from `crypto.subtle`;
and a writer that builds the new package as a `Blob` of new header bytes and
slices of the opened file, so unchanged entries are copied without being read.
The spike's reader and writer are 5,452 bytes brotli in the engine worker's
chunk, add nothing to the Studio module, and return the reference reader's
result for all 83 fixture rows in Chromium 147, Firefox 148 and WebKit 26.4.

No library, because the contract's checks are most of a reader and none of the
three candidates makes them: of the 68 invalid fixtures, fflate's `unzipSync`
refuses 9, the zip crate 22 and rc-zip 21, each with its own error and never
the contract's code, and all three accept duplicate names, `..` and absolute
names, local headers whose CRC-32, sizes or name disagree with the central
directory, a deflated `mimetype`, and entries compressed 222 and 136 times,
which they inflate. What a library adds is inflate and CRC-32, which the
browser covers. fflate's `Inflate` cannot see bytes after the final block
(P11), its streaming `Zip` writes packages that P9 refuses, and its other API
takes the whole file. The zip crate (41.5 KB brotli more in the Studio module)
and rc-zip (143 KB) read from WASM memory: the whole package copied in, and
the module's memory grows by 53 MB to open it and 102 MB to rewrite it, and
WebAssembly memory never shrinks.

From disk the first page (steps 1 to 5, `document.json` validated by the
Studio module, page 1's four resources read and checked) takes 47 ms in
Chromium, 168 ms at 4x CPU throttling and 250 ms at 6x, 59 ms in Firefox and
45 ms in WebKit, and reads 2.86 MB of the 50.2 MB file. About half of it is
the v6 validation. A `FileSystemFileHandle` reads like an input `File`. A save
to the same handle makes the old `File` unreadable, so the reader then moves
to the new file.

From Drive, range reads work from a page with a bearer token as far as an
unauthenticated probe can show: Drive's preflight allows `authorization` and
`range`, and its media server exposes `Content-Length` but not
`Content-Range`, so the size comes from the file's metadata. Pin the
revision (`revisions/{headRevisionId}?alt=media`). Choose the fetch cache mode
per engine: Chromium preflights every request with `no-store` and runs
requests for one URL one at a time with `default`. Against a Drive-like server
at 80 ms and 20 Mbit/s the first page shows 1.8 s after the metadata request
starts, against 20.4 s for today's whole download; at 300 ms and 20 Mbit/s,
3.1 s. **Gates left:** the same check against the real Drive with the
product owner's token (`spikes/s7/drive-check/`), and a phone.

Saving costs little when the unchanged entries are copied as slices: the 50 MB
package is built in 9 ms and written to the origin private file system in
43 ms in Chromium (58 ms in all at 6x), with a peak of 36 MB in Node against
216 MB for fflate's `zipSync` and 352 MB for the zip crate. Autosave stays as
plan 5.1 has it, in IndexedDB: the structure in 1 to 2 ms, a new image in
6 to 23 ms. A Drive save uploads the whole package with a resumable upload,
and first needs every resource of a lazily opened file.

## Evidence

The test package, `out/package-20p.mbs` (`evidence/gen-package.json`): 20 A5
pages, one JPEG per page in the E2-42 record's mixed sizes (0.57 to 4.19 MB,
49,975,566 bytes in all, drawn by Chromium from a fixed seed), a logo PNG on
every page and two DejaVu Sans faces; `document.json` is the SDK's
`fixtures/v6/valid/leaflet-a5.json` repeated ten times (108,154 bytes, deflated
to 6,366). 50,188,116 bytes, 27 entries. `out/package-1004.mbs` adds 977 small
resources of 1 KiB to reach P10's 1,004 entries (51,451,012 bytes). Both were
written by the spike's writer, and the reference reader accepts them with no
notice and its writer rules pass (`evidence/reference-check.jsonl`).

The browsers are Playwright's builds in the web dev shell: Chromium
147.0.7727.15 (headless shell), Firefox 148.0.2 and WebKit 26.4, driven by
playwright-core 1.59.1. CPU throttling is CDP's
`Emulation.setCPUThrottlingRate`, which slows the page's main thread only, as
S3 found; the worker runs below are therefore unthrottled. Times are medians
of five runs in fresh browser contexts unless the row says otherwise.

### Conformance

`tools/conformance-node.mjs` and `run-probes.mjs` run the spike's reader over
the SDK's `fixtures/package/` and compare each result with the reference
reader's `VALID` (15) and `INVALID` (68) tables of
`crates/mb-studio-render/tests/package_contract.rs` (code and item, notices
included). Each read takes every resource the document names, as the
reference test does.

| Reader | Chromium 147 | Firefox 148 | WebKit 26.4 | Node 22.23 |
| --- | --- | --- | --- | --- |
| `DecompressionStream`, step 5 at open | 83/83 | 83/83 | 83/83 | 82/83 |
| fflate `Inflate`, step 5 at open | 82/83 | 82/83 | 82/83 | 82/83 |
| `DecompressionStream`, step 5 when an entry is read | 81/83 | 81/83 | 81/83 | 80/83 |

The one failure of fflate is `deflate-trailing-bytes.mbs`: fflate's `Inflate`
stops at the final block and does not report how much input it used, so bytes
after it go unseen. The three browsers' `DecompressionStream` refuse them
("Extra bytes past the end" in WebKit; `probes.jsonl`, `trailingBytes`);
Node's accepts them. Checking local headers only when an entry is read (the
third row) lets `data-into-directory.mbs` and `overlapping-entries.mbs`
through with notices, because entries never read are never checked: step 5
must stay before step 6, as the contract orders it.

### Size and where it lands

esbuild 0.25.12, minified, ES2022 (the PWA's target), gzip -9 and brotli
quality 11, window 24 (`evidence/sizes.jsonl`). The Studio module variants are
built as the SDK's `scripts/build_wasm_packages.sh` builds it (Rust 1.98.0,
`wasm-release`, wasm-bindgen 0.2.127, `wasm-opt -Oz` from binaryen 129;
`evidence/build-wasm.txt`).

| Code | Raw | gzip | brotli | Lands in |
| --- | --- | --- | --- | --- |
| spike reader (`DecompressionStream`) | 12,751 | 5,069 | 4,666 | engine worker chunk |
| spike reader and writer | 15,273 | 5,919 | 5,452 | engine worker chunk |
| spike reader with fflate `Inflate` | 17,805 | 7,354 | 6,728 | engine worker chunk |
| fflate `unzipSync` and `zipSync` | 13,397 | 6,405 | 5,800 | engine worker chunk |
| fflate, whole module | 33,392 | 12,799 | 11,527 | |
| Studio module, unchanged | 3,226,687 | 1,229,367 | 898,079 | |
| added by the reference reader's code | 40,698 | 16,355 | 13,461 | Studio module |
| added by zip 9.10 (`deflate-flate2`) | 121,475 | 54,165 | 41,501 | Studio module |
| added by rc-zip 5.4 (`deflate`) | 277,902 | 175,027 | 143,233 | Studio module |

The Studio module already links flate2, miniz_oxide and crc32fast, so the
crates add their zip code only (`evidence/crate-trees.txt`). Every load of the
Studio module would carry those bytes, the inline host's included, while the
TypeScript reader is imported only by `apps/pwa/src/app/engine-worker.ts`.
fflate 0.8.4 is already a PWA dependency, for the Excel reader's worker
(`packages/studio-editor/src/data/workers/excel.ts` at `68cbc74`); that worker
is not the engine worker, so reusing it would not share bytes.

Licences and upkeep (crates.io and the npm registry, 2026-12-26): fflate
0.8.4, MIT, released 2026-12-07 after 0.8.3 in May 2026 and 0.8.2 in February
2024, one maintainer; zip 9.10.1, MIT, released 2026-12-22 (zip-rs, frequent
releases); rc-zip 5.4.1, Apache-2.0 OR MIT, released 2025-11-19, which pulls
chrono, encoding_rs, chardetng, oem_cp, oval, ownable, tracing and winnow into
the module. The spike's code is AGPL-3.0-or-later like the editor.

### Lazy open from disk

`tools/run-open.mjs` picks the package in an `<input type="file">` and times
`src/first-page.ts`: steps 1 to 5 (a 64 KiB tail read, the central directory,
then the 27 local headers in one batch of parallel reads), the mimetype,
`document.json` inflated, parsed under P13 and validated by the Studio
module's `validate` with `{"container":"package"}` (E2-40), then page 1's
resources (a photo, the logo and the two fonts, 2,788,790 bytes) read, CRC-32
and SHA-256 checked. Milliseconds, `evidence/open-chromium.jsonl`,
`open-firefox-webkit.jsonl` and `open-persistent-*.jsonl`:

| Variant | Chromium 1x | 4x | 6x | Firefox | WebKit |
| --- | --- | --- | --- | --- | --- |
| lazy, input `File`: total | 47.2 | 168.3 | 250.0 | 59 | 45 |
| of which steps 1 to 5 | 5.1 | 22.0 | 28.8 | 5 | 6 |
| of which `document.json` (validation) | 30.2 (24.2) | 108.3 (95.5) | 159.7 (142.5) | 44 (40) | 30 (20) |
| of which page 1's resources | 9.3 | 40.3 | 56.9 | 9 | 8 |
| lazy, `FileSystemFileHandle.getFile()` (origin private file system, on-disk profile) | 45.5 | 167.8 | 257.8 | 57 | not available |
| lazy, in a dedicated worker (unthrottled) | 46.0 | 44.8 | 43.6 | 56 | 51 |
| lazy, plus decoding page 1's images (`createImageBitmap`) | 86.3 | 234.5 | 300.0 | 98 | 118 |
| `file.arrayBuffer()` first, then the same reads in memory | 59.4 | 208.4 | 315.3 | 110 | 61 |
| fflate `unzipSync` of the whole file, no checks, no validation | 48.0 | 183.9 | 276.7 | 87 | 59 |
| zip crate in the module: whole file in, page 1 read, no checks, no validation | 47.5 | 172.7 | 260.3 | 95 | 55 |
| reference reader in the module: whole file, every resource hashed | 366 | 1,464 | 2,194 | 1,763 | 381 |
| 1,004 entries, one read per local header | 220.1 | 651.5 | 965.1 | 152 | 107 |
| 1,004 entries, local-header reads merged across gaps up to 64 KiB | 63.7 | 230.5 | 349.5 | 107 | 66 |

The lazy reader read 2,864,949 bytes (5.7 % of the file) in 32 reads. The
whole-file readers grow memory by the file and more: the zip crate grew the
module's memory by 53,018,624 bytes and the reference reader by 102,170,624,
and WebAssembly memory does not shrink. fflate and the zip crate are as fast as
the lazy reader here only because they make none of the contract's checks and
skip the validation (24 ms of the lazy reader's 47 ms); on this desktop a
50 MB file read takes 18 to 21 ms, which a phone's storage will not match. With
1,004 entries step 5 makes 1,004 reads of about 100 bytes; merging the reads of
entries closer than 64 KiB makes 26 and saves 156 ms at 1x and 616 ms at 6x
(`lazy-1004-merge64k`). CRC-32 in JavaScript (slice-by-8, `src/crc32.ts`) runs
at 42 ms per 50 MB in Chromium, 36 in Firefox and 28 in WebKit, and SHA-256 in
`crypto.subtle` at 44 to 47 ms (`probes.jsonl`, `crcSpeed`).

`putResource` (E2-35) fed from the reader (`probes.jsonl`, `putResources`, on
the page): page 1's four resources (2.79 MB) took 16 ms in Chromium (61 ms at
4x, 91 ms at 6x), 87 ms in Firefox and 18 ms in WebKit, against 7 ms for the
reader to read and check them; all 23 resources (50.2 MB) took 280 ms
(1,086 and 1,633 ms at 4x and 6x), 1,532 ms and 294 ms, and grew the module's
memory by 50.8 MB. The store hashes the bytes again with Rust's SHA-256, which
the reader has already checked with `crypto.subtle` (44 to 47 ms per 50 MB in
all three engines).

A `File` from `FileSystemFileHandle.getFile()` stays readable while a
`createWritable()` on the same handle is open, and throws on every read after
`close()`: `NotReadableError` in Chromium, `AbortError` in Firefox
(`probes-persistent.jsonl`, `staleFile`). Playwright's WebKit build has no
`navigator.storage.getDirectory`, so the handle rows have no WebKit figure.

### Lazy open from Drive

What Drive answers a page, probed with curl on 2026-12-26 at 23:19 UTC from
origin `http://localhost:47100`, without a valid token and with a file ID that
does not exist (`tools/drive-cors-probe.sh`, `evidence/drive-cors-probe.txt`):

- the preflight for `GET files/{id}?alt=media` with `authorization` and
  `range`: HTTP/2 200, `access-control-allow-origin` the origin,
  `access-control-allow-methods: DELETE,GET,HEAD,OPTIONS,PATCH,POST,PUT`,
  `access-control-allow-headers: authorization,range`,
  `access-control-max-age: 3600`;
- a ranged GET without a token: 403 from the media server
  (`x-guploader-uploadid`), `cache-control: private, max-age=0`,
  `access-control-expose-headers: Content-Length, Date, Server,
  Transfer-Encoding, X-GUploader-UploadID, X-Google-Trace, date, server, vary`:
  no `Content-Range`;
- with an invalid token: 401, `www-authenticate: Bearer ... invalid_token`,
  both for `files.get` and `revisions.get` with `alt=media`.

Google documents the ranges: "Partial download involves downloading only a
specified portion of a file. You can specify the portion of the file you want
to download by using a byte range with the `Range` header. For example,
`Range: bytes=500-999`", and "the `revisions.get` method also accepts the
`acknowledgeAbuse` query parameter and the `Range` header"
([Download and export files](https://developers.google.com/workspace/drive/api/guides/manage-downloads),
read 2026-12-26). If a 206 carries the same exposed headers as the 403,
`Content-Range` is unreadable and `Content-Length` gives only the part's
length, so the reader takes the file's size from `files.get`'s `size`, which
Studio's Drive client already requests
(`apps/pwa/src/integrations/google-drive/index.ts:68` at `68cbc74`). Pinning
the revision needs `headRevisionId` added to those fields; it keeps the reads
of one session on one revision while someone else saves, which a check of
`version` after the reads (as `open()` does today, line 290) can only detect.

`tools/serve.mjs` serves the package as Drive does from another origin, over
HTTP/2 with TLS (self-signed, accepted by the browser), with Drive's preflight
and exposed headers, 206 with `Content-Range`, 416 past the end, `files.get`
metadata, `revisions.get` media and resumable uploads, a simulated round trip
before each response's first byte (preflights included) and one shared
download link.

**Cache mode.** The fetch cache mode decides whether requests can run in
parallel (`evidence/preflight-cache.jsonl`, `parallel-ranges.jsonl`: eight
ranged GETs of one URL with `Authorization` at 80 ms):

| Engine | `no-store` | `default` | `no-cache` | `reload` |
| --- | --- | --- | --- | --- |
| Chromium 147 | 173 ms, 9 preflights | 657 ms, 1 preflight | 744 ms, 9 preflights | 173 ms, 9 preflights |
| Firefox 148 | 180 ms, 9 preflights | 94 ms, 1 preflight | 97 ms, 1 preflight | 186 ms, 9 preflights |
| WebKit 26.4 | 86 ms, 1 preflight | 89 ms, 1 preflight | 88 ms, 1 preflight | 88 ms, 1 preflight |

Chromium and Firefox skip their preflight cache for the modes that bypass the
HTTP cache, so each request costs a preflight first; Chromium's HTTP cache
lets one request at a time use a URL's entry, so with `default` and
`no-cache` the eight wait for each other. The response's `Cache-Control`
(none, Drive's `private, max-age=0`, or `no-store`) changes none of this.
Studio's Drive client uses `no-store` for every request today (line 167). The
spike's reader uses `no-store` in Chromium, `no-cache` in Firefox and
`default` in WebKit.

**Time to first page** (`evidence/drive-chromium.jsonl`, three runs per row;
`drive-firefox-webkit.jsonl`, one): the reader as from disk, with a 128 KiB
read of the file's head beside the tail read (the mimetype, `document.json`,
`meta.json` and the thumbnail), and step 5 run beside the reads of steps 6 to
8 (`localHeaders: 'parallel'` in `src/first-page.ts`: its refusals still come
first, so the result is the contract's). "Cold" is a new context: the
metadata request, then the open of the pinned revision, every preflight
included. 2.99 MB are read in 28 requests, in two waves.

Milliseconds to the first page. Chromium uses `no-store`, Firefox `no-cache`
and WebKit `default`; "step 5 first" checks every local header before
`document.json` is read, as the disk runs do; "`default`" is Chromium with the
other cache mode.

| Link (round trip, down) | Chromium cold (metadata) | Chromium warm | step 5 first | `default` | Firefox cold, warm | WebKit cold, warm | Whole download |
| --- | --- | --- | --- | --- | --- | --- | --- |
| local, unshaped | 68 (7) | 41 | 51 | 39 | 98, 60 | 96, 31 | |
| 80 ms, 20 Mbit/s | 1,763 (169) | 1,563 | 1,742 | 3,474 | 1,682, 1,428 | 1,686, 1,397 | 20,357 |
| 80 ms, 5 Mbit/s | 5,338 (168) | 5,144 | 5,332 | 6,917 | 5,275, 5,019 | 5,279, 4,983 | 80,752 |
| 300 ms, 20 Mbit/s | 3,076 (609) | 2,441 | 3,064 | 9,862 | 2,779, 1,867 | 2,780, 1,831 | |
| 300 ms, 5 Mbit/s | 6,669 (608) | 6,030 | 6,648 | 13,062 | 6,384, 5,452 | 6,390, 5,416 | |

Each request costs Chromium a preflight with `no-store` (29 for the 29
requests of a cold open), so a wave costs two round trips there and one in
Firefox and WebKit. A cold open in Firefox and WebKit makes three preflights:
one for the metadata URL and one for each of the two requests of the first
wave, which leave before either preflight has come back.

Today Studio downloads the whole file (`open()`, line 279 onwards): at 80 ms
and 20 Mbit/s that took 20.4 s to the first page and at 5 Mbit/s 80.8 s. The
first page's own bytes set the floor: 2.79 MB take 1.1 s at 20 Mbit/s and 4.5
s at 5 Mbit/s whatever the reader, so X2's 3 s holds on a link of about 10
Mbit/s or better for a page like this one. With 1,004 entries, step 5's 967
header reads cost Chromium a preflight each: merging reads across gaps up to
64 KiB (28 requests) cut a warm open from 3,086 to 2,214 ms at 80 ms and from
8,060 to 3,526 ms at 300 ms, and in Firefox from 2,184 to 1,952 ms and from
4,070 to 2,611 ms; in WebKit, which sent no preflights, reading the 0.9 MB of
gaps cost more than it saved (1,582 to 1,948 ms at 80 ms).

The harness for the real Drive, `spikes/s7/drive-check/`, was run against the
mock to test it (`evidence/drive-check-mock.json`): it uploads the package
with a resumable upload (or takes a file ID), then reports the status, the
readable headers and the times of ranged reads of `files.get` and
`revisions.get` media, of a suffix range, a range past the end, eight parallel
ranges in three cache modes, and four lazy opens. The token stays in the page
and goes only to `https://www.googleapis.com`.

### X6: limits, names and zip features

The reader makes every check of the contract itself, from the central
directory, before it inflates anything (steps 1 to 5); P11 bounds each
inflate to the declared size plus one byte while it runs. What the libraries
would do on their own, from `tools/library-fixtures.mjs`
(`evidence/library-fixtures.jsonl`: each library opens each fixture and reads
every entry, in its own process):

| Contract rule (fixtures) | fflate `unzipSync` | zip 9.10 | rc-zip 5.4 | Spike reader |
| --- | --- | --- | --- | --- |
| P10 ratio above 100 with real data (`compression-ratio.mbs`, `document-deflated-past-ratio.mbs`) | inflates it | inflates it | inflates it | refuses from the central directory |
| P11 data past or short of the declared size, CRC-32 (`inflates-past-declared-size.mbs`, `inflates-short-of-declared-size.mbs`, `lying-declared-size.mbs`, `stored-size-mismatch.mbs`, `crc-mismatch.mbs`) | accepts all five: `unzipSync` checks neither | refuses | refuses | refuses, output bounded |
| P11 bytes after the final deflate block (`deflate-trailing-bytes.mbs`) | accepts | accepts | the spike's driver looped | refuses (browsers) |
| P6 `..`, absolute, `\`, `:`, empty and NUL names, Unicode Path fields (`name-*.mbs`) | accepts | accepts all but NUL | accepts all but NUL | refuses |
| P8 duplicate names | accepts | accepts | accepts | refuses |
| P3 ZIP64 (`zip64.mbs`, `zip64-size.mbs`) | accepts both | accepts one | accepts one | refuses |
| P4 encryption (`encrypted.mbs`, `encrypted-strong.mbs`, `encrypted-aes.mbs`) | refuses AES only | refuses two | refuses AES only | refuses |
| P9 local headers against the central directory, data descriptors (`local-*-mismatch.mbs`, `data-descriptor-mismatch.mbs`) | accepts | accepts | refuses the method only | refuses |
| P1 gaps, overlaps, bytes before the directory, a fake end record, trailing bytes | accepts | refuses overlaps and data into the directory, as CRC errors | the same | refuses |
| P2 one disk (`multiple-disks.mbs`, `entry-on-disk-1.mbs`, `entries-on-disk-mismatch.mbs`) | accepts | refuses two | accepts | refuses |
| P12 `mimetype` rules (`mimetype-*.mbs`) | accepts | accepts | accepts | refuses |
| P7 symbolic links | accepts | accepts | accepts | refuses |

P10's entry count and totals are built cases, too large to commit, and were
not run against the libraries.

The libraries refuse what breaks their own parsing (truncated files, corrupt
deflate, some CRC and size mismatches) with their own messages, so a product
built on any of them still needs the contract's checks in its own code, and
needs the central directory's raw fields, local headers and offsets that
fflate's `unzipSync` does not expose. The zip crate exposes most of them but
reads through `Read + Seek`, which in WASM means the whole file in memory;
rc-zip's state machines ask for reads by offset, which fits range requests
(three reads to open the 20-page package), but it decodes names through
encoding detection (chardetng, oem_cp), where P6 and P8 compare bytes. Two
valid fixtures fail the libraries by design (corrupt data in entries a
package reader never reads), and `odd-names.mbs` fails in the zip crate and
rc-zip because of the spike's own name handling, not theirs.

### Saving

`tools/run-save.mjs` opens the package, changes the document's title and
writes the whole package again, then writes it with `createWritable()` to the
origin private file system and reads it back with the reader (`verifySaved`).
On-disk profiles (`PERSISTENT=1`): Playwright's default contexts are off the
record, where Chromium keeps the origin private file system and IndexedDB in
memory (`save-*-offrecord.jsonl` for comparison). Milliseconds, build plus
write, `evidence/save-chromium.jsonl`, `save-firefox-webkit.jsonl`:

| Writer | Chromium 1x | 4x | 6x | Firefox | WebKit (build only) |
| --- | --- | --- | --- | --- | --- |
| spike writer, CRC-32 from the central directory | 9.4 + 42.9 | 16.3 + 32.7 | 23.0 + 33.2 | 5 + 738 | 3 |
| spike writer, every CRC-32 computed | 90.8 + 31.5 | 360.0 + 32.7 | 552.1 + 33.2 | 125 + 573 | 71 |
| fflate `zipSync`, every entry read into memory | 185.1 + 52.8 | 678.1 + 54.7 | 1,023.1 + 53.6 | 238 + 254 | 190 |
| zip crate `raw_copy_file`, whole file in the module | 147.9 + 53.1 | 501.7 + 51.3 | 753.9 + 53.7 | 361 + 248 | 161 |
| fflate streaming `Zip` | refused by P9 | | | | |

The spike writer's output is read back with no notice; fflate's streaming
`Zip` writes general-purpose bit 3 (data descriptor) in every local header
and clears it in the central directory (`node_modules/fflate/esm/browser.js`,
line 1880 of 0.8.4: `(c < 0 && 8)`), so the reader refuses it with
`package.local_header_mismatch` on entry 0, as P9 and P12 require. Firefox
reads the source file's slices while it writes the composed `Blob` (738 ms,
against 254 ms for fflate's result already in memory). The zip crate grew the
module's memory by 102,170,624 bytes for the rewrite.

Peak memory in Node 22.23.4 (`tools/node-memory.mjs`, one process per writer,
the rise of `VmHWM` over the process after loading, three runs,
`evidence/node-memory.jsonl`), with the outputs checked by the reference
reader (`reference-check.jsonl`):

| Writer | Time | Peak rise |
| --- | --- | --- |
| reading the file into memory, for scale | 21 to 25 ms | 50.7 MB |
| spike writer, CRC-32 from the central directory | 75 to 95 ms | 35.7 to 36.5 MB |
| spike writer, every CRC-32 computed | 147 to 170 ms | 41.9 to 45.6 MB |
| fflate `zipSync` | 238 to 259 ms | 168.5 to 216.5 MB |
| zip crate `raw_copy_file` | 185 to 199 ms | 351.8 to 352.5 MB |

**Autosave** (`run-save.mjs`, three runs of seven puts each, on-disk
profiles), medians:

| Put into IndexedDB | Chromium 1x | 4x | 6x | Firefox | WebKit |
| --- | --- | --- | --- | --- | --- |
| the document object (`document.json` of 108,154 bytes) | 0.8 | 1.0 | 2.0 | 1 | 4 |
| a new image as a `Blob` (2,599,813 bytes, sliced from the opened file) | 6.1 | 5.6 | 23 | 7 | 23 |
| all 23 resources (50.2 MB) as `Blob`s, one transaction | 14.7 | 14.8 | 24.8 | 127 | 288 |
| today's autosave: the document with every resource as base64 (encoding not timed) | 172 | 486 | 686 | 1,230 | 381 |

**Saving to Drive.** Drive's uploads replace a file's whole content, so a save
sends the whole package. Google's upload guide: simple uploads are for "a
small media file (5 MB or less)", multipart for "a small file (5 MB or less)
along with metadata", and resumable uploads "for large files (greater than 5
MB)"; chunks are "multiples of 256 KB" except the last, and "a resumable
session URI expires after one week" ([Upload file
data](https://developers.google.com/workspace/drive/api/guides/manage-uploads),
read 2026-12-26). Studio's `create()` uses multipart and `update()` a simple
`PATCH` (`index.ts:317` and `:337`). Against the mock at 80 ms and 20 Mbit/s
up, the resumable upload of the 50 MB package took 20.5 s in one `PUT` and
21.0 s in six chunks of 8 MiB (`drive-chromium.jsonl`, `upload-resumable`).
The writer needs every resource's bytes, so after a lazy open from Drive the
editor must fetch the rest of the package (47.2 MB, 19 s at 20 Mbit/s) before
it can save, and the mock's session URI came back in a `Location` header that
a page can read only if Drive exposes it (a gate item).

### Commands

From `spikes/s7/` on the spike branch; its README lists them all, with the
evidence file each one writes.

```sh
tools/web.sh npm ci
tools/rust.sh sh ../tools/build-wasm.sh base zip ref rczip
tools/rust.sh cargo reapi -- build --release -p s7-check
tools/web.sh npm run table && tools/web.sh npm run generate && tools/web.sh npm run build
tools/web.sh npm run conformance && tools/web.sh npm run sizes && tools/web.sh npm run memory
tools/web.sh node tools/library-fixtures.mjs
tools/web.sh node tools/run-open.mjs chromium 1,4,6 5
tools/web.sh node tools/run-open.mjs firefox,webkit 1 5
tools/web.sh node tools/run-probes.mjs chromium,firefox,webkit
PERSISTENT=1 tools/web.sh node tools/run-save.mjs chromium 1,4,6 5
tools/web.sh node tools/run-drive.mjs chromium 3 whole
PORT=47115 DRIVE_PORT=47116 tools/web.sh node tools/run-parallel.mjs chromium,firefox,webkit
tools/web.sh sh tools/drive-cors-probe.sh
```

`tools/web.sh` and `tools/rust.sh` enter the shared `web` and `makersbrain`
dev shells; Rust 1.98.0, as the SDK pins.

## Options rejected

- **fflate in the worker.** Its `unzipSync` reads the whole file and inflates
  every entry; its streaming `Unzip` (the Excel reader's) walks local headers
  from the start of the file, so it cannot read the central directory first
  or a range of a Drive file; its `Inflate` misses trailing bytes (P11); its
  streaming `Zip` writes packages the contract refuses, and its `zipSync`
  needs every entry in memory (216 MB peak). The parts that work, `Inflate`
  and `deflateSync`, are what `DecompressionStream` and `CompressionStream`
  already do in every target browser.
- **The zip crate in the Studio module.** 41.5 KB brotli on every load of the
  module, the inline host's included, and `Read + Seek` over the whole package
  in WASM memory: 53 MB more to open, 102 MB to rewrite, kept for the session,
  next to E2-47's 256 MiB store. It also needs the contract's checks written
  around it. It stays the SDK tests' cross-check, as it is today.
- **rc-zip in the module.** Its sans-I/O design fits range reads, but 143 KB
  brotli, a dependency tree eight crates wide, and name decoding the contract
  does not want.
- **The reference reader compiled for the browser.** 13.5 KB brotli and
  conformant by definition, but it takes the whole package as one slice
  (`reader.rs`), and reading every resource with Rust's SHA-256 took 366 ms
  at 1x against 44 ms for `crypto.subtle` over the same bytes. Turning it into
  a lazy reader means writing the same state machine in Rust behind a range
  callback across the worker boundary.
- **The access token in the URL** (`access_token=`), which would make a ranged
  GET a simple request with no preflight: tokens in URLs end up in logs and
  history.

## Consequences for the plan

- 5.1, "Load lazily": confirmed, with the reader in TypeScript in the engine
  worker and no zip library. E3's first story moves the spike's reader and
  writer into `packages/studio-editor` (persistence or a `package/` module the
  engine worker imports) and runs the SDK's `VALID` and `INVALID` tables in
  Vitest and in the three Playwright engines, as the contract asks. fflate
  stays for the Excel reader only.
- 5.1, "Store resources as blobs": confirmed. Autosave never writes the
  package: the structure and new blobs go to IndexedDB as planned. After an
  open, the editor copies the package's resources into the blob store in the
  background (slices of the `File` from disk; from Drive, ranged reads of the
  rest), which a Drive save and offline use need.
- 5.1, "Send resources to WASM once": the reader feeds `putResource` page by
  page, never the whole package, since X3 allows 500 MB packages and E2-47's
  store stops at 256 MiB. `putResource` hashes again what the reader checked.
- 5.1, "Set limits": the reader enforces P10 from the central directory before
  it reads any entry data; no library helps.
- Drive (E3): add `headRevisionId` to the client's `fields`; read ranges from
  `revisions/{headRevisionId}?alt=media` with the cache mode per engine above;
  save packages with resumable uploads, since `create()` (multipart) and
  `update()` (simple `PATCH`) are documented for 5 MB or less; and a save after
  a lazy open waits for the rest of the package.
- After a save to the same file handle, the reader re-opens the new file from
  the writer's directory; reads of the old `File` fail.
- The contract needs no change. Its sentence "S7 of the plan picks the zip
  library ..." can name the result when the SDK next touches the file.
- 10.6 X6: this record's table is the list; the contract already holds the
  rules and the reader makes them all.
- 10.3: S7 is done from disk and from a Drive-like server; the real Drive and a
  phone stay gates before E3 ships Drive packages.

## Limits of the evidence

- No real Drive: the probe had no token and a missing file ID, so no 206, no
  success headers and no real `Location` were seen. The mock copies the
  headers of Drive's error responses; a 206 may expose more (or fewer)
  headers. Connection setup (DNS, TCP, TLS) is not simulated, and the link
  model is one shared queue without TCP slow start or loss.
- No phone. Desktop CPU throttling slows only the page's main thread; worker
  runs are unthrottled, and a phone's storage reads more slowly than this
  desktop's page cache, which favours the whole-file readers here.
- Firefox and WebKit timers have 1 ms resolution, and their wave counts from
  disk are not meaningful; WebKit is Playwright's Linux build (no origin
  private file system), not Safari. Their Drive rows are single runs;
  Chromium's are medians of three.
- That Chromium runs same-URL requests one at a time under `default` and
  `no-cache` is inferred from the timings and the server's request log, not
  from Chromium's source.
- `putResource` was timed on the page's main thread, not in the engine
  worker, and with the spike's build of the unchanged Studio module.
- rc-zip's row for trailing deflate bytes is empty because the spike's driver
  looped on that fixture (it gave rc-zip's entry reader an output buffer of
  exactly the declared size), not because of rc-zip.
- IndexedDB and origin-private-file-system writes went to the page cache with
  no fsync; the Chromium figures for 50 MB of `Blob`s (15 ms) do not show when
  the bytes reached the disk.
- Peak memory was measured in Node, not in a browser page.
- One document shape: 20 photo pages. Text-heavy documents with a larger
  `document.json` would spend more in the validation, which the Studio module
  owns.

## Follow-ups

- The product owner runs `spikes/s7/drive-check/` with a `drive.file` token in
  Chrome and Firefox (and Safari if possible) and on a phone, and adds the
  results to `spikes/s7/evidence/` (README, "Real Drive"). Pass: 206 for
  `files.get` and `revisions.get` media, eight parallel ranges, a readable
  resumable `Location`, lazy opens without error. If the 206 exposes
  `Content-Range`, nothing changes; if Drive answers a range with 200, the
  reader stops (it refuses anything but 206) and the editor falls back to the
  whole download.
- E3 story: the reader and writer, the tables in three engines, merged reads
  of local headers, the per-engine cache mode, resumable Drive saves, and the
  background copy into the blob store.
- Ask whether `putResource` can skip its hash when the engine worker's reader
  has checked it (E2-35's store).
