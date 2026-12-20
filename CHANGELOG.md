<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Changelog

All notable changes follow Keep a Changelog and Semantic Versioning.

## Unreleased

- Asset sources: This browser, My Drive, the MakersBrain library (`mbs-assets`)
  and other external connections answer the same search and insert calls,
  with keys of the form `source:account:itemId`. `searchSources` searches the
  connected ones in parallel and names skipped and failed sources. Drive
  connects only on request, and Save offline keeps the cached Drive copy.
- Inserted graphics and fonts record their asset key and source. `.mbs.json`
  files keep embedding the artwork and carry the origins in the optional
  `resourceOrigins` map of `makersbrain.editor:state`, with the account part
  of the key left empty so a shared file never names the Drive account.
  Older files open unchanged.
- Catalog server settings (URL and token) load through
  `loadExternalResourceSettings`, ready for a Storage and sync screen.
- The Assets page is now the Assets chooser over the real sources: This
  browser, My Drive (skipped until connected), the MakersBrain library and
  external sources. The Fonts tab searches the full font catalog in place,
  catalog previews load with the connection's token, failing sources offer
  Retry, items can be starred, and graphics can be dragged onto the label.
  **Import files** sits under the chooser. Home opens the same chooser.
- **Storage and sync**, reachable from the chooser, Home and the File menu,
  holds the MakersBrain library server URL and token, the external
  connections and the My Drive library setup, which moved there from the
  Assets page.
- `LabelEditor` takes `assetLibrary`, `assetRevision` and
  `onStorageSettings`. Without `assetSources` it offers This browser and
  `resourceProvider` in the chooser. `insertGraphic` accepts a drop point.
  `searchSources` also returns `skippedSources`, and `searchAssetSources`
  is built on it.
- Deprecated: `AssetPanel` and the `personalAssets` and `personalPanel`
  props of `LabelEditor`, which no longer have any effect.
- New Studio documents and templates use `.mbs.json` for local exports and Drive.
- Added optional Google Drive **Open with** support for a single Studio document.
- Replaced the side-panel tabs and the wide-screen pinned column with one
  inspector. Properties and Layers are its tabs; the tool rail opens Assets,
  Records and Printer in their place, each with a way back. `initialTab`
  also accepts `properties`.
- Studio Home is the landing page and replaces the New dialog. It offers a
  blank design, a label with its stock settings, a template, starting from
  data, the design in progress, recent browser designs and Assets. A reload
  returns to the editor when the user left it there.
- A Design, Data and Review switch in the document bar replaces the separate
  Data button and the working copy's own Data and Review buttons. The SVG
  and thermal rendering toggle moved into the status bar, and the bar wraps
  its printer controls only when they would not fit.
- Review is now a page over the hidden editor instead of three dialogs. Its
  Output tabs hold label printing, label sheets, La Poste sheets and file
  export. Back to Design and Escape return to the same selection, zoom and
  inspector page, and the hidden editor ignores its shortcuts.
- Drag from the top or left ruler to add a guide, Shift+R shows or hides the
  rulers, and M (or View > Measurements) shows the selection's distance to each
  trim edge. Measurements never print.
- New labels on Home and Media & zones without a printer can look up label
  stock by printer. Choosing one sets the size, shape and resolution and
  selects that printer.
- Added the Assets chooser (`AssetChooser`) for graphics, fonts and templates
  across This browser, My Drive, the MakersBrain library, external sources and,
  when one exists, Team assets. It searches only connected sources, names the
  skipped ones with a Connect button, reports a failing source without hiding
  the others, pages each source separately and offers only the actions a
  source declares. `LabelEditor` shows it on the Assets page when the host
  passes `assetSources`, and keeps the older Assets panel otherwise. Studio
  Home opens it as a page from Assets and from the Template card. The app has
  no production asset sources yet, so it still shows the older panel.

- Split structural and standalone editor styles so the reusable package remains
  independent of MakersBrain UI and no longer injects a theme on import.
- Added the optional MB UI/Shadcn semantic adapter and applied it, including the
  canonical brand lockup and native light/dark palettes, to the hosted PWA.
- Added clean-package and browser acceptance for both styling modes.

## 0.1.0 - 2026-08-29

- Added the reusable Svelte 5 editor and installable offline PWA.
- Added canonical v4 SDK adapters, persistence, templates, and print routes.
- Added the synthetic licensed catalogue and publication policy checks.
- Added a usable IndexedDB document library, editable guides and view controls.
- Made pending WebUSB response reads cooperatively cancellable.
- Added aspect-preserving resize, template transform controls, capability-based
  media limits, library rename/delete, themes, private collection export, and
  offline PDF/File System Access browser acceptance.
- Added package-consumer, notices, PWA update, checksum, and release gates.
