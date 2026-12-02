<script lang="ts">
  /**
   * /banco: bank movements, read only (bronze + silver). Filters and the
   * selected movement live in the URL; filtering is local over the whole history.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Button, FilterSelect } from '$lib/components/ui';
  import { FileUp, Loader2, Search, X } from '$lib/components/icons';
  import PeriodSelector from '$lib/components/dashboard/PeriodSelector.svelte';
  import BankImportDialog from '$lib/components/bank/BankImportDialog.svelte';
  import BankMovementDetail from '$lib/components/bank/BankMovementDetail.svelte';
  import BankMovementsTable from '$lib/components/bank/BankMovementsTable.svelte';
  import BankTotals from '$lib/components/bank/BankTotals.svelte';
  import { formatCurrency, formatDateShort, formatDateTime } from '$lib/formatters';
  import {
    bankService,
    type BankCatalog,
    type BankImport,
    type BankMovement,
  } from '$lib/services/BankService';
  import {
    bankFiltersQuery,
    computeTotals,
    FILTER_STATUSES,
    filterMovements,
    groupByMonth,
    neighbors,
    parseBankFilters,
    STATUS_LABELS,
    type BankFilters,
  } from '$lib/utils/bank';
  import { periodLabel } from '$lib/utils/dashboard';

  let movements = $state<BankMovement[]>([]);
  let imports = $state<BankImport[]>([]);
  let catalog = $state<BankCatalog>({ classes: [], categories: [] });
  let loading = $state(true);
  let error = $state<string | null>(null);
  let importOpen = $state(false);

  const latest = $derived(movements.at(-1) ?? null);
  const firstYear = $derived(movements[0] ? Number(movements[0].date.slice(0, 4)) : undefined);
  // Without a period in the URL, the year of the latest movement
  const referenceDate = $derived(latest ? new Date(`${latest.date}T12:00:00`) : new Date());
  const filters = $derived(parseBankFilters(page.url.searchParams, referenceDate));
  const selected = $derived.by(() => {
    const value = Number(page.url.searchParams.get('mov'));
    return Number.isInteger(value) && value > 0 ? value : null;
  });

  const filtered = $derived(filterMovements(movements, filters));
  const totals = $derived(computeTotals(filtered));
  const groups = $derived(groupByMonth(filtered));
  const around = $derived(
    selected != null ? neighbors(filtered, selected) : { prev: null, next: null }
  );
  const selectedAccount = $derived(
    selected != null
      ? (movements.find((m) => m.transactionNumber === selected)?.account ?? latest?.account)
      : null
  );
  const lastImport = $derived(
    imports.reduce<BankImport | null>(
      (acc, i) => (!acc || i.importedAt > acc.importedAt ? i : acc),
      null
    )
  );

  const categoryLabels = $derived(new Map(catalog.categories.map((c) => [c.key, c.label])));
  const classLabels = $derived(new Map(catalog.classes.map((c) => [c.key, c.label])));
  const hasFilters = $derived(!!(filters.status || filters.cls || filters.cat || filters.q.trim()));

  async function load() {
    loading = true;
    const [m, i, c] = await Promise.all([
      bankService.getMovements(),
      bankService.getImports(),
      bankService.getCatalog(),
    ]);
    loading = false;
    if (!m.success || !m.data) {
      error = m.error ?? 'No se pudieron cargar los movimientos.';
      return;
    }
    error = null;
    movements = m.data;
    imports = i.data ?? [];
    if (c.data) catalog = c.data;
  }

  onMount(load);

  function navigate(next: Partial<BankFilters>, mov: number | null = selected) {
    // A pending search would otherwise fire later and undo this change
    clearTimeout(typing);
    lastUrlQuery = next.q ?? query;
    goto(bankFiltersQuery({ ...filters, q: query, ...next }, mov), {
      keepFocus: true,
      noScroll: true,
    });
  }

  function select(transactionNumber: number | null) {
    goto(bankFiltersQuery(filters, transactionNumber), { keepFocus: true, noScroll: true });
  }

  // Free text: local while typing, into the URL after a pause
  let query = $state('');
  let lastUrlQuery = '';
  $effect(() => {
    if (filters.q !== lastUrlQuery) {
      lastUrlQuery = filters.q;
      query = filters.q;
    }
  });
  let typing: ReturnType<typeof setTimeout> | undefined;
  function onQueryInput(value: string) {
    query = value;
    clearTimeout(typing);
    typing = setTimeout(() => {
      lastUrlQuery = value;
      goto(bankFiltersQuery({ ...filters, q: value }, selected), {
        keepFocus: true,
        noScroll: true,
        replaceState: true,
      });
    }, 300);
  }

  const categoriesForClass = $derived(
    filters.cls
      ? catalog.categories.filter((c) =>
          movements.some((m) =>
            m.lines.some((l) => l.class === filters.cls && l.category === c.key)
          )
        )
      : catalog.categories
  );
</script>

<svelte:head>
  <title>Banco - Procesador Contable</title>
</svelte:head>

<header class="header">
  <div>
    <p class="eyebrow">Tesorería</p>
    <h1>Banco</h1>
    {#if latest}
      <p class="lede">
        Saldo al {formatDateShort(latest.date)}:
        <strong>{formatCurrency(latest.balance)}</strong>
        {#if lastImport}
          <span class="muted">
            · último archivo importado el {formatDateTime(lastImport.importedAt)}
          </span>
        {/if}
      </p>
    {/if}
  </div>
  <Button variant="secondary" onclick={() => (importOpen = true)}>
    <FileUp size={16} /> Cargar JSON
  </Button>
</header>

{#if loading && movements.length === 0}
  <p class="state"><Loader2 size={16} class="spin" /> Cargando movimientos…</p>
{:else if error}
  <p class="state error">{error}</p>
{:else if movements.length === 0}
  <div class="empty">
    <p>Todavía no hay movimientos del banco.</p>
    <p class="muted">Cargue el JSON de movimientos de ICBC para empezar.</p>
  </div>
{:else}
  <section class="filters" aria-label="Filtros">
    <PeriodSelector
      period={filters.period}
      now={new Date()}
      minYear={firstYear}
      onchange={(period) => navigate({ period }, null)}
    />
    <div class="selects">
      <FilterSelect
        label="Estado"
        placeholder="Todos los estados"
        clearable
        options={FILTER_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
        value={filters.status}
        onchange={(v) => navigate({ status: v as BankFilters['status'] })}
      />
      <FilterSelect
        label="Clase"
        placeholder="Todas las clases"
        clearable
        options={catalog.classes.map((c) => ({ value: c.key, label: c.label }))}
        value={filters.cls}
        onchange={(v) => navigate({ cls: v as BankFilters['cls'], cat: null })}
      />
      <FilterSelect
        label="Categoría"
        placeholder="Todas las categorías"
        clearable
        options={categoriesForClass.map((c) => ({ value: c.key, label: c.label }))}
        value={filters.cat}
        onchange={(v) => navigate({ cat: v })}
      />
      <label class="search">
        <Search size={14} />
        <span class="visually-hidden">Buscar</span>
        <input
          type="search"
          placeholder="Concepto, contraparte, CUIT, planilla…"
          value={query}
          oninput={(e) => onQueryInput((e.currentTarget as HTMLInputElement).value)}
        />
      </label>
      {#if hasFilters}
        <Button
          variant="ghost"
          size="sm"
          onclick={() => {
            query = '';
            navigate({ status: null, cls: null, cat: null, q: '' });
          }}
        >
          <X size={14} /> Limpiar
        </Button>
      {/if}
    </div>
  </section>

  <BankTotals {totals} period={periodLabel(filters.period)} />

  {#if filtered.length === 0}
    <div class="empty">
      <p>No hay movimientos con estos filtros en {periodLabel(filters.period)}.</p>
    </div>
  {:else}
    <BankMovementsTable
      {groups}
      {selected}
      {categoryLabels}
      {classLabels}
      onselect={(tx) => select(tx)}
    />
  {/if}
{/if}

{#if selected != null && selectedAccount}
  <BankMovementDetail
    account={selectedAccount}
    transactionNumber={selected}
    prev={around.prev}
    next={around.next}
    {categoryLabels}
    {classLabels}
    onnavigate={(tx) => select(tx)}
    onclose={() => select(null)}
  />
{/if}

<BankImportDialog bind:open={importOpen} onimported={load} />

<style>
  .header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--spacing-4);
    flex-wrap: wrap;
    margin-bottom: var(--spacing-6);
  }

  .header h1 {
    margin: 0.25rem 0 0.5rem;
    font-size: var(--font-size-3xl);
    color: var(--color-text-primary);
  }

  .eyebrow {
    margin: 0;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-size: var(--font-size-xs);
    color: var(--color-text-tertiary);
    font-weight: var(--font-weight-semibold);
  }

  .lede {
    margin: 0;
    color: var(--color-text-secondary);
  }

  .lede strong {
    color: var(--color-text-primary);
    font-variant-numeric: tabular-nums;
  }

  .muted {
    color: var(--color-text-tertiary);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--spacing-3);
    margin-bottom: var(--spacing-4);
  }

  .selects {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--spacing-2);
  }

  /* Same height and radius as FilterSelect and Button size="sm" */
  .search {
    display: inline-flex;
    align-items: center;
    gap: var(--spacing-2);
    height: var(--spacing-8);
    padding: 0 var(--spacing-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    color: var(--color-text-tertiary);
    transition: border-color var(--transition-base);
  }

  .search:focus-within {
    border-color: var(--color-primary-400);
  }

  .search input {
    padding: 0;
    background: transparent;
    color: var(--color-text-primary);
    font-family: var(--font-sans);
    font-size: var(--font-size-sm);
  }

  .search input {
    border: none;
    min-width: 16rem;
    outline: none;
  }

  .state {
    display: flex;
    align-items: center;
    gap: var(--spacing-2);
    color: var(--color-text-secondary);
  }

  .state.error {
    color: var(--color-error);
  }

  .empty {
    padding: var(--spacing-8);
    text-align: center;
    border: 1px dashed var(--color-border);
    border-radius: var(--radius-md);
    color: var(--color-text-secondary);
  }

  .empty p {
    margin: 0;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
