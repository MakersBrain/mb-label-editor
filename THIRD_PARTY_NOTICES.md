<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Third-party notices

The application links to Svelte, Vite, TypeScript, Playwright, Vitest, AJV,
`@makersbrain/ui`, and the sibling `@makersbrain/studio-sdk` and
`@makersbrain/printer-sdk`. Package versions
and publisher license metadata are locked in `package-lock.json`. MakersBrain UI
is AGPL-3.0-only; its Bitter and IBM Plex Sans WOFF2 subsets retain the
SIL Open Font License 1.1. Studio also bundles static TrueType faces
(regular and bold) in `packages/studio-editor/assets/fonts` so a label can embed
a printable face without a network fetch: IBM Plex Sans, IBM Plex Mono, Inter,
Open Sans, Lato, Montserrat, Oswald, Playfair Display, Merriweather and Source
Code Pro under the same SIL Open Font License 1.1, and Roboto and Roboto Mono
under the Apache License 2.0; `bundled-fonts.json` records each file's licence,
origin and hash. Public assets are original synthetic MakersBrain resources
with per-entry provenance and content hashes.

No Print Master, Ateliera, proprietary vendor catalogue, or APK-derived asset
is included. Local `.mb-assets` imports remain private browser data.

## PDF assembly and data readers

The browser bundle includes these MIT-licensed packages.

- `pdf-lib` — Copyright (c) 2019 Andrew Dillon
- `@pdf-lib/standard-fonts` — Copyright (c) 2018 Andrew Dillon
- `@pdf-lib/upng` — Copyright (c) 2017 Photopea
- `pako` — Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn
- `@duckdb/duckdb-wasm` and DuckDB — Copyright 2018-2025 Stichting DuckDB Foundation
- `js-sha256` — Copyright Chen, Yi-Cyuan 2014-2025
- `sql.js` — Copyright (c) 2017 sql.js authors
- `fflate` and `fzstd` — Copyright (c) 2020, 2023, 2026 Arjun Barrett
- `hyparquet`, `hyparquet-compressors` and `hysnappy` — Hyperparam
- SnappyJS — Copyright (c) 2016 Zhipeng Jia
- Brotli.js — Copyright 2015 Devon Govett
- `xmlchars` — Copyright Louis-Dominique Dubeau and contributors to xmlchars
- `json-bignum` — Copyright (c) 2012-2013 Datalanche, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The zlib port in `pako` retains the zlib license. The `tslib` helpers are
distributed under 0BSD.

The Apache License 2.0 applies to Apache Arrow (Copyright 2016-2024 The
Apache Software Foundation), FlatBuffers, `@swc/helpers`, `ssf` and
`frac` (Copyright 2012-present SheetJS) and portions of the Brotli decoder
(Copyright 2013 Google Inc.).
The PWA includes the full Apache license, Arrow notices and the BSD
3-clause license for `qs` in
`THIRD_PARTY_NOTICES.txt`.

The XML reader `saxes` includes code from `sax` under the ISC License.

Copyright (c) Contributors

Copyright (c) Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
