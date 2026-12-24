<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  export interface LabelStock {
    dpi: number;
    shape: 'rectangle' | 'round' | 'continuous';
    bleed: number;
    safe: number;
    cut: boolean;
    marks: boolean;
    /** Set when the size came from a printer's stock list; the host selects that printer. */
    printerId?: string;
  }
  export interface NewDesign {
    title: string;
    width: number;
    height: number;
    /** Present for labels only. Blank designs carry no printer settings. */
    label?: LabelStock;
  }
</script>

<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import {
    findStock,
    PRINT_PRODUCT_KINDS,
    PRINT_PRODUCTS,
    PRINT_REGIONS,
    preferredPrintRegion,
    printProductSizes,
    stockKey,
    stockSize,
    type LabelDocument,
    type StockGroup,
  } from '@makersbrain/studio-editor';

  interface Props {
    brand: Snippet;
    /** Blank design sizes: name, width and height in millimetres. */
    formats: readonly (readonly [string, number, number])[];
    /** The printer's resolution and continuous support, used as the label defaults. */
    labelDefaults: { dpi: number; continuous: boolean };
    /** The design open in the editor, offered first so Home never strands work in progress. */
    current?: { title: string; elements: number };
    recent: LabelDocument[];
    dataReady: boolean;
    onCreate: (design: NewDesign) => void;
    onResume: () => void;
    onOpenRecent: (document: LabelDocument) => void;
    /** Without a file, the host shows its own picker where the browser has one. */
    onOpenFile: (file?: File) => void;
    onOpenDrive?: () => void;
    onData: () => void;
    onAssets: () => void;
    /** Opens Storage and sync: the catalog server, external sources and My Drive. */
    onStorage?: () => void;
    /** Opens the Assets chooser on Templates. Without it the Template card offers files and My Drive only. */
    onTemplates?: () => void;
    /** Each printer's label stock, the selected printer first; loaded when the Label card opens. */
    loadStock?: () => Promise<StockGroup[]>;
  }
  let {
    brand,
    formats,
    labelDefaults,
    current,
    recent,
    dataReady,
    onCreate,
    onResume,
    onOpenRecent,
    onOpenFile,
    onOpenDrive,
    onData,
    onAssets,
    onStorage,
    onTemplates,
    loadStock,
  }: Props = $props();

  /** Print shop, Label and Template expand in place; Blank design and data start straight away. */
  let expanded = $state<'' | 'label' | 'template' | 'custom' | 'print'>('');
  let customWidth = $state(100);
  let customHeight = $state(100);
  const label = $state({ width: 103, height: 164, shape: 'rectangle', bleed: 0, safe: 0, cut: false, marks: false } as {
    width: number;
    height: number;
    shape: LabelStock['shape'];
    bleed: number;
    safe: number;
    cut: boolean;
    marks: boolean;
  });
  /** Seeded from the selected printer each time the Label card opens, then the user's to change. */
  let dpi = $state<number | undefined>();
  let heading: HTMLHeadingElement | undefined = $state();
  /** Home replaces the editor, so focus starts on its heading instead of falling to the page. */
  onMount(() => heading?.focus());
  let stock: StockGroup[] = $state.raw([]);
  let stockChoice = $state('');
  /** The printer whose stock set the size; cleared when the size is edited by hand. */
  let stockPrinter = $state('');
  function toggle(section: typeof expanded) {
    expanded = expanded === section ? '' : section;
    if (expanded === 'label') {
      dpi = labelDefaults.dpi;
      // Reloaded on each opening, so the selected printer's stock stays first.
      if (loadStock)
        loadStock()
          .then((groups) => (stock = groups))
          .catch(() => (stock = []));
    }
  }
  function chooseStock(key: string) {
    stockChoice = key;
    const found = findStock(stock, key);
    stockPrinter = found?.printer.id ?? '';
    if (!found) return;
    const { printer, preset } = found;
    const continuous = preset.shape === 'continuous';
    label.width = preset.widthMm;
    if (preset.heightMm) label.height = preset.heightMm;
    label.shape = continuous && !(printer.continuousMedia?.supported ?? true) ? 'rectangle' : preset.shape;
    dpi = printer.dpi;
  }
  function editedByHand() {
    stockChoice = '';
    stockPrinter = '';
  }
  const canPick = 'showOpenFilePicker' in globalThis;
  function pickFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) onOpenFile(file);
  }
  function createLabel(event: SubmitEvent) {
    event.preventDefault();
    const shape =
      label.shape === 'continuous' && !labelDefaults.continuous && !stockPrinter ? 'rectangle' : label.shape;
    onCreate({
      title: 'Label',
      width: label.width,
      height: label.height,
      label: {
        dpi: dpi || labelDefaults.dpi,
        shape,
        bleed: label.bleed,
        safe: label.safe,
        cut: label.cut,
        marks: label.marks,
        ...(stockPrinter ? { printerId: stockPrinter } : {}),
      },
    });
  }
  function createCustom(event: SubmitEvent) {
    event.preventDefault();
    onCreate({ title: 'Design', width: customWidth, height: customHeight });
  }
  let printRegion = $state(preferredPrintRegion(navigator.languages));
  const printProducts = $derived(PRINT_PRODUCTS.filter((product) => product.region === printRegion));
  let printProductId = $state('');
  /** Changing the country keeps no product of the previous one. */
  const printProduct = $derived(printProducts.find((product) => product.id === printProductId) ?? printProducts[0]);
  const millimetres = (value: number) => String(Math.round(value * 10) / 10);
  const size = ([width, height]: readonly [number, number]) => `${millimetres(width)} × ${millimetres(height)} mm`;
  function createPrint(event: SubmitEvent) {
    event.preventDefault();
    const { name, width, height, bleed, safe, shape } = printProduct;
    onCreate({
      title: name,
      width,
      height,
      label: { dpi: 300, shape: shape ?? 'rectangle', bleed, safe, cut: true, marks: false },
    });
  }
  const modified = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
</script>

<div class="studio-home mb-studio">
  <header class="home-bar">
    <div class="brand">{@render brand()}</div>
    <span class="here" aria-current="page">Home</span>
    {#if onStorage}<button type="button" class="storage" onclick={onStorage}>Storage and sync</button>{/if}
    <button type="button" class="assets" data-home-return="graphic" onclick={onAssets}>Assets</button>
  </header>
  <main class="home-main" aria-labelledby="home-title">
    <h1 id="home-title" tabindex="-1" bind:this={heading}>What are you making?</h1>
    {#if current}
      <button type="button" class="resume" onclick={onResume}
        ><strong>Continue {current.title}</strong><small
          >{current.elements} {current.elements === 1 ? 'element' : 'elements'} · open in the editor</small
        ></button
      >
    {/if}
    <div class="start-grid">
      <section class="start-card" aria-labelledby="start-blank">
        <h2 id="start-blank">Blank design</h2>
        <p>An empty page in millimetres. Choose output when you review.</p>
        <div class="size-chips" role="group" aria-label="Blank design size">
          {#each formats as format (format[0])}
            <button
              type="button"
              class="size-chip"
              onclick={() => onCreate({ title: format[0], width: format[1], height: format[2] })}
              ><strong>{format[0]}</strong><small>{format[1]} × {format[2]} mm</small></button
            >
          {/each}
          <button type="button" class="size-chip" aria-expanded={expanded === 'custom'} onclick={() => toggle('custom')}
            ><strong>Custom size</strong><small>Width and height</small></button
          >
        </div>
        {#if expanded === 'custom'}
          <form class="inline-form" onsubmit={createCustom}>
            <label>Width (mm)<input type="number" min="1" step="0.1" required bind:value={customWidth} /></label>
            <label>Height (mm)<input type="number" min="1" step="0.1" required bind:value={customHeight} /></label>
            <button type="submit" class="primary">Create design</button>
          </form>
        {/if}
      </section>
      <section class="start-card" aria-labelledby="start-print">
        <h2 id="start-print">Print shop</h2>
        <p>Start at a VistaPrint size, with its bleed and safe area.</p>
        <button type="button" class="card-action" aria-expanded={expanded === 'print'} onclick={() => toggle('print')}
          >Choose a product</button
        >
        {#if expanded === 'print'}
          <form class="inline-form" onsubmit={createPrint}>
            <label class="wide"
              >Country<select bind:value={printRegion}
                >{#each PRINT_REGIONS as region (region.id)}<option value={region.id}>{region.name}</option
                  >{/each}</select
              ></label
            >
            <label class="wide"
              >Product<select value={printProduct.id} onchange={(event) => (printProductId = event.currentTarget.value)}
                >{#each PRINT_PRODUCT_KINDS as kind (kind.id)}{@const items = printProducts.filter(
                    (product) => product.kind === kind.id,
                  )}{#if items.length}<optgroup label={kind.name}
                      >{#each items as item (item.id)}<option value={item.id}
                          >{item.name} · {size([item.width, item.height])}</option
                        >{/each}</optgroup
                    >{/if}{/each}</select
              ></label
            >
            <p class="hint">
              {size(printProductSizes(printProduct).bleed)} with bleed. Keep text inside {size(
                printProductSizes(printProduct).safe,
              )}.
            </p>
            <button type="submit" class="primary">Create design</button>
          </form>
        {/if}
      </section>
      <section class="start-card" aria-labelledby="start-label">
        <h2 id="start-label">Label</h2>
        <p>Look up label stock by printer, or enter its size.</p>
        <button type="button" class="card-action" aria-expanded={expanded === 'label'} onclick={() => toggle('label')}
          >Set label stock</button
        >
        {#if expanded === 'label'}
          <form class="inline-form label-form" onsubmit={createLabel}>
            {#if stock.length}<label class="wide"
                >Label stock<select value={stockChoice} onchange={(event) => chooseStock(event.currentTarget.value)}
                  ><option value="">Custom size</option>{#each stock as group (group.printer.id)}<optgroup
                      label={group.printer.displayName}
                      >{#each group.presets as item (item.id)}<option value={stockKey(group.printer, item)}
                          >{item.name} · {stockSize(item)}</option
                        >{/each}</optgroup
                    >{/each}</select
                ></label
              >{/if}
            <label
              >Width (mm)<input
                type="number"
                min="1"
                step="0.1"
                required
                bind:value={label.width}
                oninput={editedByHand}
              /></label
            >
            <label
              >Height (mm)<input
                type="number"
                min="1"
                step="0.1"
                required
                bind:value={label.height}
                oninput={editedByHand}
              /></label
            >
            <label>DPI<input type="number" min="1" step="1" required bind:value={dpi} /></label>
            <label
              >Shape<select bind:value={label.shape}
                ><option value="rectangle">Rectangle</option><option value="round">Round</option
                >{#if labelDefaults.continuous || label.shape === 'continuous'}<option value="continuous"
                    >Continuous</option
                  >{/if}</select
              ></label
            >
            <label>Bleed (mm)<input type="number" min="0" step="0.1" bind:value={label.bleed} /></label>
            <label>Safe inset (mm)<input type="number" min="0" step="0.1" bind:value={label.safe} /></label>
            <label class="check"><input type="checkbox" bind:checked={label.cut} /> Show cut line</label>
            <label class="check"><input type="checkbox" bind:checked={label.marks} /> Registration marks</label>
            <button type="submit" class="primary">Create label</button>
          </form>
        {/if}
      </section>
      <section class="start-card" aria-labelledby="start-template">
        <h2 id="start-template">Template</h2>
        <p>Start from a saved design in this browser, a file or My Drive.</p>
        {#if onTemplates}
          <button type="button" class="card-action" data-home-return="template" onclick={onTemplates}
            >Choose template</button
          >
        {:else}
          <button
            type="button"
            class="card-action"
            aria-expanded={expanded === 'template'}
            onclick={() => toggle('template')}>Choose template</button
          >
        {/if}
        {#if expanded === 'template' || onTemplates}
          <div class="inline-form">
            {#if canPick}<button type="button" onclick={() => onOpenFile()}>Open a file</button>{:else}<label
                class="file-button"
                >Open a file<input type="file" accept=".mbs.json,.json,application/json" onchange={pickFile} /></label
              >{/if}
            {#if onOpenDrive}<button type="button" onclick={onOpenDrive}>Open from My Drive</button>{/if}
            {#if recent.length}<p class="hint">Saved designs are listed under Recent.</p>{/if}
          </div>
        {/if}
      </section>
      <section class="start-card" aria-labelledby="start-data">
        <h2 id="start-data">Start with data</h2>
        <p>Choose rows from a spreadsheet, then pick a design.</p>
        <button type="button" class="card-action" disabled={!dataReady} onclick={onData}>Choose data</button>
      </section>
    </div>
    <section class="recent" aria-labelledby="home-recent">
      <h2 id="home-recent">Recent</h2>
      {#if recent.length}
        <ul>
          {#each recent as document (document.id)}
            <li>
              <button type="button" onclick={() => onOpenRecent(document)}
                ><strong>{document.title}</strong><small
                  >{document.media.width} × {document.media.height} mm · {modified(document.modifiedAt)}</small
                ></button
              >
            </li>
          {/each}
        </ul>
      {:else}
        <p class="hint">Designs you save in this browser appear here.</p>
      {/if}
    </section>
  </main>
</div>

<style>
  .studio-home {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    overflow: auto;
    color: var(--mble-text);
    background: var(--mble-surface-sunken);
    font-family: var(--mble-font-ui);
  }
  .home-bar {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    gap: 0.75rem;
    align-items: center;
    min-height: 3rem;
    padding: calc(0.3rem + env(safe-area-inset-top, 0px)) calc(0.75rem + env(safe-area-inset-right, 0px)) 0.3rem
      calc(0.75rem + env(safe-area-inset-left, 0px));
    background: var(--mble-background);
    border-bottom: 1px solid var(--mble-border);
  }
  h1:focus {
    outline: none;
  }
  .file-button {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.35rem 0.75rem;
    border: 1px solid var(--mble-border-strong);
    border-radius: var(--mble-radius-sm);
    cursor: pointer;
  }
  .file-button input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }
  .file-button:focus-within {
    outline: 2px solid var(--mble-primary);
    outline-offset: 2px;
  }
  .here {
    font-weight: 600;
    padding-left: 0.75rem;
    border-left: 1px solid var(--mble-border);
  }
  .storage {
    margin-left: auto;
  }
  .storage + .assets {
    margin-left: 0;
  }
  .assets {
    margin-left: auto;
  }
  .home-main {
    box-sizing: border-box;
    width: 100%;
    max-width: 68rem;
    margin: 0 auto;
    padding: 1.5rem 1rem 3rem;
  }
  h1 {
    margin: 0 0 1rem;
    font-size: var(--mble-text-view-title);
  }
  h2 {
    margin: 0;
    font-size: var(--mble-text-body);
  }
  p {
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  .resume,
  .start-card {
    box-sizing: border-box;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-md);
    background: var(--mble-surface);
  }
  .resume {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    width: 100%;
    margin-bottom: 1rem;
    padding: 0.75rem 1rem;
    text-align: left;
  }
  .resume small,
  .size-chip small,
  .recent small {
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
    font-weight: 400;
  }
  .start-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
    gap: 0.75rem;
    align-items: start;
  }
  .start-card {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 1rem;
  }
  .card-action {
    align-self: flex-start;
  }
  .size-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .size-chip {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.05rem;
    padding: 0.35rem 0.6rem;
    text-align: left;
  }
  .inline-form {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
    gap: 0.5rem;
    align-items: end;
  }
  .inline-form label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: var(--mble-text-small);
  }
  .inline-form label.check {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .inline-form .hint,
  .inline-form label.wide {
    grid-column: 1 / -1;
  }
  .recent {
    margin-top: 1.5rem;
  }
  .recent ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 0.5rem;
    margin: 0.6rem 0 0;
    padding: 0;
    list-style: none;
  }
  .recent li button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    width: 100%;
    padding: 0.6rem 0.75rem;
    text-align: left;
  }
  .recent .hint {
    margin-top: 0.5rem;
  }
  @media (pointer: coarse) {
    .size-chip,
    .card-action,
    .resume,
    .file-button,
    .inline-form label.check,
    .assets,
    .storage,
    .inline-form button,
    .recent li button {
      min-height: 2.75rem;
    }
  }
</style>
