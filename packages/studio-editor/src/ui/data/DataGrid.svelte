<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { comparison, emptyQuery, operators, queryTable, type DataQuery } from '../../data/query.js';
  import type { DataTable } from '../../data/source.js';

  let {
    table,
    selection = $bindable([]),
    query = $bindable(emptyQuery()),
    french = false,
  }: {
    table: DataTable;
    selection: number[];
    query?: DataQuery;
    french?: boolean;
  } = $props();
  const t = (en: string, fr: string) => (french ? fr : en);
  let draft = $state<DataQuery>(untrack(() => $state.snapshot(query)));
  let result = $state.raw(untrack(() => queryTable(table, query)));
  let error = $state('');
  let selectedOnly = $state(false);
  let page = $state(0);
  let inspected = $state<number>();
  let scroll = $state<HTMLDivElement>();
  const size = 25;
  const phone = new MediaQuery('(max-width: 40rem)');
  const narrow = new MediaQuery('(max-width: 48rem)');
  let drawer = $state<HTMLDialogElement>();
  $effect(() => {
    const node = drawer;
    if (!node) return;
    node.showModal();
    return () => node.close();
  });
  const compact = $derived(phone.current && table.fields.length > 2);
  const mobileColumns = $state([0, 1]);
  const displayed = $derived(compact ? mobileColumns : table.fields.map((_, i) => i));
  const checked = $derived(new Set(selection));
  const visible = $derived(selectedOnly && selection.length ? selection : result.matches);
  const pages = $derived(Math.max(1, Math.ceil(visible.length / size)));
  const current = $derived(Math.min(page, pages - 1));
  const rows = $derived(visible.slice(current * size, (current + 1) * size));
  const picked = $derived(rows.filter((id) => checked.has(id)).length);
  const numberOf = (id: number) => table.rowNumbers?.[id] ?? id + 1;
  let showFilters = $state(false);
  const selectAll = $derived(
    t(
      result.matches.length === 1 ? 'Select 1 match' : `Select all ${result.matches.length} matches`,
      `Tout sélectionner (${result.matches.length})`,
    ),
  );
  function cancelFilters() {
    showFilters = false;
    draft = $state.snapshot(query);
    error = '';
  }
  const labels = [
    'contient',
    'égal à',
    'est vide',
    'est rempli',
    'supérieur à',
    'inférieur à',
    'nombre entre',
    'avant',
    'après',
    'date entre',
  ];
  function go(p: number) {
    page = p;
    inspected = undefined;
    scroll?.scrollTo(0, 0);
  }
  function change(ids: number[], include: boolean) {
    const affected = new Set(ids);
    selection = result.matches.filter((id) => (affected.has(id) ? include : checked.has(id)));
    if (!selection.length) selectedOnly = false;
  }
  function apply(next: DataQuery) {
    try {
      const updated = queryTable(table, next);
      const keep = updated.matches.filter((id) => checked.has(id));
      const lost = selection.length - keep.length;
      if (
        lost &&
        !confirm(t(`Apply and deselect ${lost} hidden rows?`, `Appliquer et décocher ${lost} lignes masquées ?`))
      ) {
        draft = $state.snapshot(query);
        return;
      }
      result = updated;
      query = next;
      draft = structuredClone(next);
      selection = keep;
      error = '';
      selectedOnly = false;
      showFilters = false;
      go(0);
    } catch (e) {
      error = String(e instanceof Error ? e.message : e);
    }
  }
  function sort(field: string) {
    const prev = query.sort;
    const same = prev?.field === field;
    const next =
      same && prev.descending ? undefined : { field, descending: same, mode: same ? prev.mode : ('text' as const) };
    apply({ ...$state.snapshot(query), sort: next });
  }
</script>

<section class="results" aria-label={t('Source rows', 'Lignes source')}>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      apply($state.snapshot(draft));
    }}
  >
    {#snippet searchColumn()}
      <select aria-label={t('Search column', 'Colonne à rechercher')} bind:value={draft.column}
        ><option value="">{t('All columns', 'Toutes les colonnes')}</option>
        {#each table.fields as field (field)}<option>{field}</option>{/each}
      </select>
    {/snippet}
    <div class="line">
      <input
        type="search"
        aria-label={t('Search rows', 'Rechercher des lignes')}
        placeholder={t('Search rows…', 'Rechercher…')}
        bind:value={draft.search}
      />
      {#if !phone.current}{@render searchColumn()}{/if}
      <button type="submit" class="outline">{t('Search', 'Chercher')}</button>
      <button
        type="button"
        class="outline"
        aria-expanded={showFilters}
        onclick={() => {
          if (showFilters) draft = $state.snapshot(query);
          showFilters = !showFilters;
        }}>{t('Filters', 'Filtres')} {query.filters.length || ''}</button
      >
      {#if query.filters.length || query.search || query.column || query.sort || draft.filters.length}
        <button type="button" onclick={() => apply(emptyQuery())}>{t('Reset filters', 'Réinitialiser')}</button>
      {/if}
      {#if query.sort}
        <label
          >{query.sort.field}
          <select
            aria-label={t('Sort as', 'Trier comme')}
            value={query.sort.mode}
            onchange={(e) =>
              apply({
                ...$state.snapshot(query),
                sort: { ...query.sort!, mode: e.currentTarget.value as 'text' | 'number' | 'date' },
              })}
          >
            <option value="text">{t('Text', 'Texte')}</option><option value="number">{t('Number', 'Nombre')}</option
            ><option value="date">Date</option>
          </select>
        </label>
      {/if}
    </div>
    {#snippet conditions()}
      <div class="filters">
        {#if phone.current}<label>{t('Search in', 'Rechercher dans')} {@render searchColumn()}</label>{/if}
        {#each draft.filters as filter, i (filter)}
          <div class="line">
            <select aria-label={t('Filter column', 'Colonne du filtre')} bind:value={filter.field}
              >{#each table.fields as field (field)}<option>{field}</option>{/each}</select
            >
            <select aria-label={t('Operator', 'Opérateur')} bind:value={filter.op}>
              {#each Object.entries(operators) as [key, label], j (key)}<option value={key}
                  >{french ? labels[j] : label}</option
                >{/each}
            </select>
            {#if !['empty', 'filled'].includes(filter.op)}
              <input
                type={comparison(filter.op) === 'date' ? 'date' : 'text'}
                aria-label={t('Filter value', 'Valeur du filtre')}
                bind:value={filter.value}
                required
              />
            {/if}
            {#if ['between', 'dates'].includes(filter.op)}
              <input
                type={filter.op === 'dates' ? 'date' : 'text'}
                aria-label={t('Upper bound', 'Borne supérieure')}
                bind:value={filter.end}
                required
              />
            {/if}
            <button type="button" onclick={() => draft.filters.splice(i, 1)}>{t('Remove', 'Retirer')}</button>
          </div>
        {/each}
        <div class="line">
          <select aria-label={t('Match conditions', 'Appliquer les conditions')} bind:value={draft.any}>
            <option value={false}>{t('Match all', 'Toutes')}</option><option value={true}
              >{t('Match any', 'Au moins une')}</option
            >
          </select>
          <button
            class="outline"
            type="button"
            onclick={() => draft.filters.push({ field: table.fields[0], op: 'contains', value: '', end: '' })}
            >+ {t('Add filter', 'Ajouter un filtre')}</button
          >
          <button type="submit" class="primary">{t('Apply filters', 'Appliquer les filtres')}</button>
          <button type="button" onclick={cancelFilters}>{t('Cancel', 'Annuler')}</button>
        </div>
      </div>
    {/snippet}
    {#if showFilters}
      {#if narrow.current}
        <dialog bind:this={drawer} oncancel={cancelFilters} aria-label={t('Filters', 'Filtres')}>
          <h2>{t('Filters', 'Filtres')}</h2>
          {@render conditions()}
          {#if error}<p role="alert">{error}</p>{/if}
        </dialog>
      {:else}
        {@render conditions()}
      {/if}
    {:else if query.filters.length}
      <div class="line active">
        {#each query.filters as f (f)}
          <span
            >{f.field}
            {french ? labels[Object.keys(operators).indexOf(f.op)] : operators[f.op]}
            {['filled', 'empty'].includes(f.op) ? '' : f.value}
            {['between', 'dates'].includes(f.op) ? '– ' + f.end : ''}</span
          >
        {/each}
      </div>
    {/if}
    {#if error && !drawer}<p role="alert">{error}</p>{/if}
    {#if result.invalid}<p>
        {result.invalid}
        {t(
          'rows with values that could not be compared. Use ISO dates and numbers without grouping.',
          'lignes non comparables. Utilisez des dates ISO et des nombres sans séparateur de milliers.',
        )}
      </p>{/if}
  </form>
  <div class="line toolbar">
    <span aria-live="polite"
      >{table.rows.length}
      {table.rows.length === 1 ? t('row', 'ligne') : t('rows', 'lignes')} · {result.matches.length}
      {result.matches.length === 1 ? t('match', 'résultat') : t('matches', 'résultats')} ·
      <strong>{selection.length} {t('selected', 'sélectionnées')}</strong></span
    >
    <button disabled={!result.matches.length} aria-label={selectAll} onclick={() => (selection = [...result.matches])}
      >{phone.current ? t('Select all', 'Tout cocher') : selectAll}</button
    >
    <button
      aria-pressed={selectedOnly}
      disabled={!selection.length}
      onclick={() => {
        selectedOnly = !selectedOnly;
        go(0);
      }}>{selectedOnly ? t('Show matches', 'Voir les résultats') : t('Show selected', 'Voir la sélection')}</button
    >
    <button
      disabled={!selection.length}
      aria-label={t('Clear selection', 'Tout décocher')}
      onclick={() => {
        selection = [];
        selectedOnly = false;
        go(0);
      }}>{phone.current ? t('Clear', 'Effacer') : t('Clear selection', 'Tout décocher')}</button
    >
  </div>
  {#if compact}
    <div class="line compact">
      {#each mobileColumns as column, position (position)}
        <select
          aria-label={t(`Visible column ${position + 1}`, `Colonne affichée ${position + 1}`)}
          value={column}
          onchange={(e) => {
            const next = Number(e.currentTarget.value);
            if (next === mobileColumns[1 - position]) mobileColumns[1 - position] = column;
            mobileColumns[position] = next;
          }}
        >
          {#each table.fields as field, i (field)}<option value={i}>{field}</option>{/each}
        </select>
      {/each}
    </div>
  {/if}
  <div class="grid" bind:this={scroll}>
    {#if !rows.length}
      <p>
        {table.rows.length
          ? t('No matches. Reset filters to see all rows.', 'Aucun résultat. Réinitialisez les filtres.')
          : t('No rows. Try another range or source.', 'Aucune ligne. Changez de plage ou de source.')}
      </p>
    {:else}
      <table>
        <thead
          ><tr>
            <th
              ><input
                type="checkbox"
                aria-label={t('Select page', 'Sélectionner la page')}
                checked={picked === rows.length}
                indeterminate={picked > 0 && picked < rows.length}
                onchange={(e) => change(rows, e.currentTarget.checked)}
              /></th
            >
            <th>{t('Row', 'Ligne')}</th>
            {#each displayed as col (col)}
              {@const field = table.fields[col]}
              <th
                aria-sort={query.sort?.field === field ? (query.sort.descending ? 'descending' : 'ascending') : 'none'}
              >
                <button type="button" title={field} onclick={() => sort(field)}
                  >{field}{query.sort?.field === field ? (query.sort.descending ? ' ↓' : ' ↑') : ''}</button
                >
              </th>
            {/each}
          </tr></thead
        >
        <tbody>
          {#each rows as id (id)}
            <tr class:chosen={checked.has(id)}>
              <td
                ><input
                  type="checkbox"
                  aria-label={t(`Select row ${numberOf(id)}`, `Sélectionner ligne ${numberOf(id)}`)}
                  checked={checked.has(id)}
                  onchange={(e) => change([id], e.currentTarget.checked)}
                /></td
              >
              <td
                ><button
                  aria-expanded={inspected === id}
                  title={t('Inspect row', 'Voir la ligne')}
                  onclick={() => (inspected = inspected === id ? undefined : id)}>{numberOf(id)}</button
                ></td
              >
              {#each displayed as j (j)}
                <td title={table.rows[id][j]}
                  ><button class="cell" tabindex="-1" onclick={() => (inspected = inspected === id ? undefined : id)}
                    >{table.rows[id][j] ?? ''}</button
                  ></td
                >
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
  {#if inspected !== undefined}
    {@const record = table.rows[inspected]}
    <div class="line inspect">
      <button onclick={() => (inspected = undefined)}>{t('Close', 'Fermer')}</button>
      {#each table.fields as field, i (field)}<span><b>{field}</b> {record[i]}</span>{/each}
    </div>
  {/if}
  {#if pages > 1}<div class="line pages">
      <button disabled={!current} onclick={() => go(current - 1)}>{t('Previous', 'Précédent')}</button>
      {current + 1} / {pages}
      <button disabled={current >= pages - 1} onclick={() => go(current + 1)}>{t('Next', 'Suivant')}</button>
    </div>{/if}
</section>

<style>
  .results {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    min-height: 0;
    min-width: 0;
    flex: 1;
  }
  .line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .line input,
  .line select {
    max-width: min(100%, 14rem);
  }
  input[type='search'] {
    flex: 1 1 11rem;
  }
  .filters,
  .inspect {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    background: var(--mble-surface-muted);
    padding: 0.6rem;
    max-height: 28dvh;
    overflow: auto;
  }
  .filters {
    flex-direction: column;
    flex-wrap: nowrap;
  }
  .filters .line {
    flex: none;
  }
  .active span {
    padding: 0.25rem 0.45rem;
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface-muted);
  }
  .inspect {
    overflow-wrap: anywhere;
    gap: 1rem;
  }
  .toolbar {
    gap: 0.15rem;
    color: var(--mble-text-muted);
  }
  .toolbar span {
    margin-right: auto;
  }
  .toolbar strong {
    color: var(--mble-primary);
  }
  .toolbar button[aria-pressed='true'] {
    background: var(--mble-primary-tint);
  }
  .pages {
    justify-content: center;
  }
  .grid {
    flex: 1;
    overflow: auto;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-md);
    min-height: 8rem;
    background: var(--mble-surface);
  }
  table {
    width: 100%;
    border-spacing: 0;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    text-align: left;
  }
  th,
  td {
    border-bottom: 1px solid var(--mble-border);
    padding: 0.15rem 0.35rem;
  }
  th {
    position: sticky;
    top: 0;
    background: var(--mble-surface-muted);
    z-index: 1;
  }
  th:first-child,
  td:first-child {
    position: sticky;
    left: 0;
    background: var(--mble-surface);
    width: 2.5rem;
    text-align: center;
  }
  th:first-child {
    z-index: 2;
    background: var(--mble-surface-muted);
  }
  th:nth-child(2) {
    width: 3.75rem;
  }
  tr:hover td {
    background: var(--mble-surface-muted);
  }
  tr.chosen td {
    background: var(--mble-primary-tint);
  }
  th button,
  button.cell {
    display: block;
    width: 100%;
    max-width: 22rem;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  th button {
    font-weight: 600;
  }
  input[type='checkbox'] {
    accent-color: var(--mble-primary);
    width: 1rem;
    height: 1rem;
    cursor: pointer;
  }
  @media (pointer: coarse) {
    input[type='checkbox'] {
      width: 1.5rem;
      height: 1.5rem;
      margin: 0.625rem;
    }
  }
  p {
    margin: 0.5rem;
  }
  [role='alert'] {
    color: var(--mble-danger);
  }
  button.outline {
    border-color: var(--mble-border-strong);
    background: var(--mble-surface);
  }
  @media (max-width: 48rem) {
    dialog {
      margin: auto auto 0;
      width: 100%;
      max-width: 100%;
      max-height: 85dvh;
      padding: 1rem;
      box-sizing: border-box;
      color: var(--mble-text);
      background: var(--mble-surface);
      border: 0;
      border-top: 1px solid var(--mble-border);
      border-radius: var(--mble-radius-md) var(--mble-radius-md) 0 0;
    }
    dialog::backdrop {
      background: var(--mble-scrim);
    }
    dialog .filters {
      max-height: none;
    }
    .results {
      min-height: 24rem;
    }
    .line {
      gap: 0.25rem;
    }
    .line input,
    .line select {
      max-width: 100%;
      flex: 1 1 7rem;
    }
    .toolbar span {
      width: 100%;
    }
    button.cell,
    th button {
      max-width: 9rem;
    }
    .filters {
      max-height: 35dvh;
    }
  }
  @media (max-width: 40rem) {
    .compact select {
      width: 0;
      flex: 1;
    }
    table {
      table-layout: fixed;
    }
    th,
    td {
      padding-inline: 0;
    }
    th:first-child {
      width: 2.9rem;
    }
    th:nth-child(2) {
      width: 3.3rem;
    }
    th button,
    button.cell {
      max-width: 100%;
    }
  }
</style>
