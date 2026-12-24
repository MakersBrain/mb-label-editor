# MakersBrain Studio

`@makersbrain/studio-editor` is the reusable Svelte 5 editor for strict v4
MakersBrain label documents. `apps/pwa` is the installable, offline-capable MB
UI application. Documents and print jobs remain local unless the user selects
the authenticated loopback route or explicitly submits through a configured
cloud print service.

```sh
npm install
npm test
npm run check
npm run build
npm run test:browser
npm run release:candidate
```

The browser suite uses Chromium for open/save, touch/rulers, autosave recovery,
and offline reload. It also starts the real sibling `mb-printer api serve` on
an ephemeral loopback port and tests pair, validate, submit, SSE, poll, cancel,
restart, revocation, CORS, and Private Network Access preflight. If the CLI
binary is not already built, Cargo and access to the sibling
`../mb-printer-cli` workspace are required.

The SDKs are connected through `PrinterSdk`, a narrow injectable interface. The
production app loads two WebAssembly packages: `@makersbrain/studio-sdk`, which
validates, renders, measures, materializes, exports and imports documents, and
the printers-only build of `@makersbrain/printer-sdk`, which holds the printer
catalogue, media, planning, status and execution. Tests may use a deterministic
in-memory implementation.

The reusable package remains independent of `@makersbrain/ui`: consumers select
`core.css` plus the dependency-free `themes/standalone.css`. The first-party PWA
installs MB UI and selects `themes/mb-ui.css`, which maps the same editor token
contract through MB UI's Shadcn-compatible semantic variables and adds the
canonical `BrandLockup` in the application shell.

The production browser-WASM and Node-WASM artifacts are built from the sibling
SDKs and smoke-tested against the Studio SDK's shared exact packed-raster, PNG,
PDF, and La Poste fixtures. Web Bluetooth/WebUSB still require explicit browser permission
and physical hardware for the device acceptance matrix.

Operational documentation is in [docs/user-guide.md](docs/user-guide.md),
[docs/device-guide.md](docs/device-guide.md), and
[docs/deployment-guide.md](docs/deployment-guide.md).

The [MakersBrain Studio roadmap](docs/mb-studio-plan.md) covers the product
scope and how to reuse Drive and the existing asset catalog.

The [MakersBrain Studio Sheets add-on](integrations/google-sheets/addon/README.md)
maps template fields to spreadsheet columns, suggests matching headers and
remembers each mapping per user, tab and template.
The [bound Google Sheets pilot](integrations/google-sheets/README.md)
imports selected inventory rows into an isolated tab for offline M110 previews.
Gestion also supports confirmed direct M110 and M110S printing.
Receipt is disabled until the PWA build specifies approved dialog origins.

Open [Data](docs/user-guide.md#choose-data-for-a-batch) to filter and select
rows from local files, Google Drive or Google Sheets before choosing a label.
The [design plan](docs/data-view-plan.md) describes the workflow and the
[Google setup](DEPLOYMENT.md#optional-google-drive-access) covers API access.

The External resources manager starts with an `mbprint-asset-catalog`
connection at `http://127.0.0.1:8766`. Users can add, edit, test, enable, and
select named connections from the File menu. Connection metadata is remembered
but bearer tokens remain in memory. `VITE_ASSET_CATALOG_URL` changes the first
connection's build-time default. Its typed client is generated from the pinned
OpenAPI contract with `npm run generate:asset-catalog -w @makersbrain/studio-editor`.

In a Drive-enabled build, [choose a folder in My Drive](docs/user-guide.md#choosing-a-folder-in-my-drive)
to reuse artwork, fonts and links across devices. Settings backup has its own
opt-in permission. See the [Drive library plan](docs/google-drive-asset-library-plan.md)
for the design and pilot checklist. The [Studio thumbnail plan](docs/studio-drive-thumbnails-plan.md)
covers how to preview saved labels and templates in Drive's grid view.

Cloud printing connects to the standalone `mb-print-cloud` JSON API. The PWA
remembers only its service URL, tenant, and selected printer; the print-only
bearer token remains in memory for the current page session. The typed client
is generated from the pinned broker contract with
`npm run generate:cloud-print -w @makersbrain/studio-editor`.

Licensed under AGPL-3.0-or-later. See [LICENSE](LICENSE).

The reusable package is released publicly through npmjs. `release:candidate`
performs the local, non-publishing release build and writes reproducible npm,
PWA, source, SBOM, notice, and checksum evidence to `release-artifacts/`.

## Building against the SDKs

The editor follows two SDKs, each from a sibling checkout pinned to a commit
rather than to its moving `main`:

- `MakersBrain/mb-printer-sdk` at `.github/printer-sdk-ref`, from which CI,
  the workflows and the Docker image build the WASM printer SDK
  (`@makersbrain/printer-sdk`) without its Studio code, with
  `npm run build:printers`;
- `MakersBrain/mb-studio-sdk` at `.github/studio-sdk-ref`, which holds the
  Studio document schemas, fixtures and v5 corpus that the model types, the
  corpus check and the tests read, and from which CI, the workflows and the
  Docker image build the WASM Studio SDK (`@makersbrain/studio-sdk`) with
  `npm run build`.

The editor footer shows the Studio SDK's build as `sdk-<version>`; its tooltip
names both builds.

A change that spans repositories therefore lands in the SDK first:

```sh
npm run sdk:pin                    # record ../mb-printer-sdk's and ../mb-studio-sdk's main
npm run sdk:pin -- printer         # or one of them: printer or studio
npm run sdk:pin -- studio <sha>    # at an explicit commit
```

The workflows check out both SDKs at their pins and refuse a pin that is not on
its SDK's `main`, so the editor never builds from an unmerged branch.
