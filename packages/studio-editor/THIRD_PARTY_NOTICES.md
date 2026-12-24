<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Third-party notices

This package uses Svelte and integrates `@makersbrain/studio-sdk` and
`@makersbrain/printer-sdk`, whose modules the host passes in. Dependency
versions and publisher license metadata are recorded in the workspace lockfile.
Bundled public assets are original synthetic MakersBrain works with per-entry
provenance. No vendor APK-derived or proprietary catalogue asset is included.

`assets/fonts` carries static TrueType faces (regular and bold) so a label can
embed a printable face offline: IBM Plex Sans, IBM Plex Mono, Inter, Open Sans,
Lato, Montserrat, Oswald, Playfair Display, Merriweather and Source Code Pro
under the SIL Open Font License 1.1, and Roboto and Roboto Mono under the
Apache License 2.0. The files are the static instances served by Google Fonts.
`assets/fonts/bundled-fonts.json` records each file's family, weight, licence,
origin and SHA-256; keep this notice with them.

The regular and bold DejaVu Sans files are subsets of the fonts in
`mb-cli-printer/packages/mbprint-fonts-dejavu` for legacy label rendering.
They include Latin, Greek, Cyrillic, common punctuation and currency symbols.
See [the DejaVu font license](assets/fonts/DejaVu-LICENSE.txt) for the
Bitstream Vera and Arev notices.

The batch PDF exporter uses `pdf-lib` (MIT, copyright 2019 Andrew Dillon)
to assemble pages rendered by the printer SDK. Its license is included in
the `pdf-lib` package.

The SVG importer uses `saxes` and `xmlchars` to read XML. Their packages
include the license texts and copyright notices.
