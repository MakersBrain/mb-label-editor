# @makersbrain/studio-editor

Reusable Svelte 5 thermal-label editor, strict v4 document adapters, browser
print routes, offline persistence, batch data, and La Poste workflows.

Install with `npm install @makersbrain/studio-editor`. The JavaScript package has
no dependency on MakersBrain UI and does not inject global styles.

For the dependency-free standalone theme:

```ts
import { LabelEditor } from '@makersbrain/studio-editor';
import '@makersbrain/studio-editor/core.css';
import '@makersbrain/studio-editor/themes/standalone.css';
```

The legacy `@makersbrain/studio-editor/style.css` export combines those two
stylesheets for backwards compatibility.

## Layer entry points

The root entry exports the editor and its components. Each layer of the
package also has an entry point of its own, which loads that layer and the
layers below it, never the Svelte components:

| Entry point | Contents |
| --- | --- |
| `@makersbrain/studio-editor/model` | label document types and document helpers |
| `@makersbrain/studio-editor/core` | commands, history, geometry, text runs, templates, codes, `EditorPort` |
| `@makersbrain/studio-editor/engine` | printer SDK boundary: document translation, materialization, plan execution, `createPrinterSdk` and the `PrinterSdkWasm` module interface |
| `@makersbrain/studio-editor/persistence` | `EditorDatabase` (IndexedDB) and the autosaver |
| `@makersbrain/studio-editor/formats` | Studio files, asset imports, SVG export, browser file helpers |
| `@makersbrain/studio-editor/output` | print routes and jobs, continuous media, batches, sheets, La Poste, device transports |
| `@makersbrain/studio-editor/sources` | asset sources and registry, asset catalog client, external resources, fonts, `AssetLibrary` |
| `@makersbrain/studio-editor/data` | data sources, queries and field mapping |

```ts
import { defaultDocument } from '@makersbrain/studio-editor/model';
import { DocumentHistory, updateDocument } from '@makersbrain/studio-editor/core';
```

Each name comes from the layer that declares it: `ContinuousMediaError`, for
example, is exported by `/core`, not by `/output`. `/model` and `/core` load
in plain Node, without a bundler or Svelte. `/output` and `/sources`, like the
root entry, import JSON files and need a bundler. Importing only
`/persistence` leaves the stored preferences untyped; the root entry declares
their type.

## Editor composition

Use `exportBatchPdf(sdk, jobs)` to export up to 1,000 pages in one PDF.
Each job supplies a resolved `document` and a positive integer `copies`.
The helper renders each document once, preserves its physical dimensions
and keeps its copies together in input order.

`LabelEditor` takes its services, such as the printer SDK, the printers and
the asset sources, as one `StudioServices` object through Svelte context.
Call `setStudioServices` while the host component initialises, and give a
value that changes as a getter so the editor follows it:

```svelte
<script lang="ts">
  import {
    LabelEditor,
    createEditorStore,
    defaultDocument,
    setStudioServices,
    type PrinterSdk,
  } from '@makersbrain/studio-editor';
  const editor = createEditorStore(defaultDocument());
  let sdk = $state.raw<PrinterSdk>();
  setStudioServices({
    printing: {
      get sdk() {
        return sdk;
      },
      get materializer() {
        return sdk;
      },
    },
    host: { persistData: true },
  });
</script>

<LabelEditor {editor} />
```

The groups are `printing` (`sdk`, `materializer`, `printers`, `printerId`,
`onPrinter`), `assets` (`resourceProvider`, `sources`, `library`,
`revision`) and `host` (`onStorageSettings`, `onOpenTemplate`,
`onChooseData`, `persistData`). An absent service keeps the editor's
default: without `assets.sources`, for example, the chooser offers This
browser and `assets.resourceProvider`. The matching `LabelEditor` props,
such as `sdk` and `persistData`, are deprecated but keep working until the
next major release, and a prop wins over the same service in the context.

For temporary records, give `host.persistData` as `false` and pass
`initialTab="data"` to `LabelEditor`. The Data panel skips browser storage
and Library saves a new template with no records. The host manages any
separate autosave.

`LabelEditor` renders a menu bar, a drawing toolbar, the canvas, and a sidebar
holding Layers and Properties. Everything else — Media & zones, Data, Assets,
Library, Guides — opens as a modal dialog from the `Label` and `View` menus.

Host applications extend the shell through four slots:

```svelte
<LabelEditor {editor}>
  <BrandLockup slot="brand" product="Studio"/>
  <Menu slot="menu-start" label="File">…</Menu>
  <Menu slot="menu-end" label="Print">…</Menu>
  <svelte:fragment slot="actions">…</svelte:fragment>
  <div slot="sidebar">…</div>
</LabelEditor>
```

External assets use a provider boundary. A host may give a client directly:

```svelte
<script lang="ts">
  import {
    AssetCatalogClient,
    LabelEditor,
    createEditorStore,
    defaultDocument,
    setStudioServices,
  } from '@makersbrain/studio-editor';
  const editor = createEditorStore(defaultDocument());
  const resourceProvider = new AssetCatalogClient({
    baseUrl: 'http://127.0.0.1:8766',
    token: () => sessionStorage.getItem('asset-catalog-token') ?? undefined
  });
  setStudioServices({ assets: { resourceProvider } });
</script>

<LabelEditor {editor}/>
```

`AssetCatalogClient` follows the bundled `mbprint-asset-catalog` OpenAPI
contract. Regenerate its schema after updating the pinned contract with
`npm run generate:asset-catalog`.

Applications that need multiple named endpoints can use
`ExternalResourceConnectionManager`, `assetCatalogProviderFactory`, and
`ExternalResourceConnectionsPanel`. Persist `manager.connections()` and the
selected connection ID, but keep credentials in the manager's session token
store. A future service integrates by implementing `ExternalResourceProvider`
and registering an `ExternalResourceProviderFactory`; the Assets panel and
connection manager do not need provider-specific changes.

For cloud printing, configure the exported `CloudPrintClient` with a tenant and
a token callback, then share one `CloudPrintRoute` between the current-label,
batch, and La Poste workflows. `CloudPrintJobController` publishes job state
and performs explicit cancellation/recovery without adding cloud methods to
the generic `PrintRoute` interface. Tokens are evaluated for each request and
are never persisted by the package. Regenerate its bundled schema with
`npm run generate:cloud-print` after updating the pinned `mb-print-cloud`
contract.

`Menu` and `Modal` are exported so host menus and dialogs match the editor's,
and `insertElement(editor, type)` adds a default element of any insert type.

For MakersBrain products, install `@makersbrain/ui` separately and select the
optional adapter:

```ts
import { LabelEditor } from '@makersbrain/studio-editor';
import '@makersbrain/studio-editor/core.css';
import '@makersbrain/studio-editor/themes/mb-ui.css';
```

The adapter imports MB UI tokens, fonts, foundations, and its Shadcn semantic
variable bridge. The editor consumes only its own `--mble-*` contract, keeping
product branding and generic component-library choices outside editor logic.

Copyright MakersBrain contributors. Licensed under AGPL-3.0-or-later; the full
license is included as `LICENSE`.

## Styles

Import `core.css` plus one theme. `themes/standalone.css` is dependency-free:
its tokens and its pattern classes (`mb-panel`, `mb-tabs`, `mb-notice`,
`mb-badge`, `mb-empty`, `mb-table-wrap`, `mb-datalist`) are a literal
snapshot of `@makersbrain/ui` 0.2.0, so the editor looks the same with either
theme. `themes/mb-ui.css` instead imports the mb-ui tokens, fonts, base and
pattern stylesheets and maps them onto the editor's `--mble-*` tokens; it
requires `@makersbrain/ui` in the host application. Never import both.
