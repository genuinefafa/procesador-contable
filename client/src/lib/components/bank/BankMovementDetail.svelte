<script lang="ts">
  /**
   * Side panel with one bank movement: bronze (what the bank says, its
   * versions and origin) and silver (the classification lines). Read only.
   */
  import { ChevronDown, ChevronLeft, ChevronRight, Loader2, X } from '$lib/components/icons';
  import {
    formatCuit,
    formatCurrency,
    formatDateShort,
    formatDateTime,
    formatInvoiceLabel,
  } from '$lib/formatters';
  import { bankService, type BankMovementDetail } from '$lib/services/BankService';
  import { ORIGIN_LABELS, SOURCE_LABELS, STATUS_LABELS } from '$lib/utils/bank';

  interface Props {
    account: string;
    transactionNumber: number;
    prev: number | null;
    next: number | null;
    categoryLabels: Map<string, string>;
    classLabels: Map<string, string>;
    onnavigate: (transactionNumber: number) => void;
    onclose: () => void;
  }

  let {
    account,
    transactionNumber,
    prev,
    next,
    categoryLabels,
    classLabels,
    onnavigate,
    onclose,
  }: Props = $props();

  let detail = $state<BankMovementDetail | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);

  $effect(() => {
    const tx = transactionNumber;
    let cancelled = false;
    loading = true;
    error = null;
    bankService.getMovement(account, tx).then((r) => {
      if (cancelled) return;
      loading = false;
      if (r.success && r.data) detail = r.data;
      else error = r.error ?? 'No se pudo cargar el movimiento.';
    });
    return () => {
      cancelled = true;
    };
  });

  const previousVersions = $derived(detail ? detail.versions.slice(0, -1).reverse() : []);

  function prettyRaw(raw: string): string {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }

  /** The statement and line a converted row was built from (`_pdf` in its raw). */
  function pdfSource(raw: string): { file: string | null; line: string } | null {
    try {
      const parsed = JSON.parse(raw) as { _pdf?: { file?: unknown; line?: unknown } };
      const line = parsed._pdf?.line;
      if (typeof line !== 'string') return null;
      const file = parsed._pdf?.file;
      return { file: typeof file === 'string' ? file : null, line: line.trimEnd() };
    } catch {
      return null;
    }
  }

  const pdf = $derived(detail ? pdfSource(detail.raw) : null);

  function onkeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) return;
    if (e.key === 'Escape') onclose();
    else if (e.key === 'ArrowUp' && prev != null) onnavigate(prev);
    else if (e.key === 'ArrowDown' && next != null) onnavigate(next);
  }
</script>

<svelte:window {onkeydown} />

<aside class="panel" aria-label="Detalle del movimiento">
  <header class="panel-header">
    <div class="nav">
      <button
        class="icon-btn"
        disabled={prev == null}
        onclick={() => prev != null && onnavigate(prev)}
        aria-label="Movimiento anterior"
      >
        <ChevronLeft size={16} />
      </button>
      <button
        class="icon-btn"
        disabled={next == null}
        onclick={() => next != null && onnavigate(next)}
        aria-label="Movimiento siguiente"
      >
        <ChevronRight size={16} />
      </button>
    </div>
    <span class="tx">#{transactionNumber}</span>
    <button class="icon-btn" onclick={onclose} aria-label="Cerrar detalle">
      <X size={16} />
    </button>
  </header>

  {#if error}
    <p class="state error">{error}</p>
  {:else if loading || detail?.transactionNumber !== transactionNumber}
    <!-- Never show the previous movement under the new number while paging -->
    <p class="state"><Loader2 size={16} class="spin" /> Cargando…</p>
  {:else if detail}
    {@const d = detail}
    <section class="summary">
      <p class="concept">{d.concept}</p>
      <p class="amount" class:positive={d.amount > 0}>{formatCurrency(d.amount)}</p>
      <p class="meta">
        {formatDateShort(d.date)} · saldo {formatCurrency(d.balance)}
        <span class="badge status-{d.status}">{STATUS_LABELS[d.status]}</span>
      </p>
    </section>

    <section>
      <h3>Clasificación</h3>
      {#if d.lines.length === 0}
        <p class="muted">Sin clasificar: ninguna regla lo resolvió.</p>
      {:else}
        <ul class="lines">
          {#each d.lines as l (l.id)}
            <li class="line" class:low={l.confidence === 'low'}>
              <div class="line-main">
                <span class="line-cat">{categoryLabels.get(l.category) ?? l.category}</span>
                <span class="num">{formatCurrency(l.amount)}</span>
              </div>
              <div class="line-meta">
                <span>{classLabels.get(l.class) ?? l.class}</span>
                <span>·</span>
                <span
                  >{ORIGIN_LABELS[l.origin] ?? l.origin}{l.ruleKey ? ` (${l.ruleKey})` : ''}</span
                >
                {#if l.confidence === 'low'}<span class="badge status-classified_low">
                    Confianza baja
                  </span>{/if}
                {#if l.origin === 'manual' && l.version < d.version}<span
                    class="badge status-stale_manual">Hecha sobre la versión {l.version}</span
                  >{/if}
              </div>
              {#if l.counterpartTaxId}
                <div class="line-meta">CUIT {formatCuit(l.counterpartTaxId)}</div>
              {/if}
              {#if l.description}<div class="line-meta">{l.description}</div>{/if}
              {#if l.invoice}
                <div class="line-link">
                  {formatInvoiceLabel(
                    l.invoice.invoiceType,
                    l.invoice.pointOfSale,
                    l.invoice.invoiceNumber
                  )}
                  del {formatDateShort(l.invoice.issueDate)}
                  {#if l.invoice.receiverName}· {l.invoice.receiverName}{/if}
                  {#if l.invoice.total != null}· {formatCurrency(l.invoice.total)}{/if}
                </div>
              {/if}
              {#if l.installment}
                <div class="line-link">
                  {l.installment.loanName}, cuota {l.installment.number} (vence {formatDateShort(
                    l.installment.dueDate
                  )}){#if l.installment.estimated}, estimada{/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if d.sheetHint}
        <div class="hint">
          <p class="hint-title">Planilla de movimientos</p>
          <p>
            {d.sheetHint.cat ?? 'Sin categoría'}
            {#if d.sheetHint.description}· {d.sheetHint.description}{/if}
          </p>
          {#if d.sheetHint.bankDescription}<p class="muted">{d.sheetHint.bankDescription}</p>{/if}
        </div>
      {/if}
    </section>

    <section>
      <h3>Banco</h3>
      <dl>
        <dt>Fecha contable</dt>
        <dd>{d.date}</dd>
        {#if d.valueDate}<dt>Fecha valor</dt>
          <dd>{d.valueDate}</dd>{/if}
        {#if d.operatedAt}<dt>Operación</dt>
          <dd>{formatDateTime(d.operatedAt)}</dd>{/if}
        <dt>Concepto</dt>
        <dd>{d.concept}{d.conceptCode ? ` (${d.conceptCode})` : ''}</dd>
        {#if d.ticket}<dt>Comprobante</dt>
          <dd>{d.ticket}</dd>{/if}
        {#if d.channel}<dt>Canal</dt>
          <dd>{d.channel}</dd>{/if}
        {#if d.counterpartName}<dt>Contraparte</dt>
          <dd>{d.counterpartName}</dd>{/if}
        {#if d.counterpartTaxId}<dt>CUIT</dt>
          <dd>{formatCuit(d.counterpartTaxId)}</dd>{/if}
        {#if d.counterpartCbu}<dt>CBU</dt>
          <dd class="mono">{d.counterpartCbu}</dd>{/if}
        {#if d.counterpartBank}<dt>Banco</dt>
          <dd>{d.counterpartBank}</dd>{/if}
        {#if d.reason}<dt>Motivo</dt>
          <dd>{d.reason}{d.reasonCode ? ` (${d.reasonCode})` : ''}</dd>{/if}
        <dt>Saldo</dt>
        <dd>{formatCurrency(d.balance)}</dd>
      </dl>
    </section>

    <section>
      <h3>Origen</h3>
      <dl>
        <dt>Fuente</dt>
        <dd>{SOURCE_LABELS[d.source]}</dd>
        {#if d.versions.at(-1)?.import}
          {@const imp = d.versions.at(-1)!.import!}
          <dt>Archivo</dt>
          <dd class="mono small">{imp.filename}</dd>
          <dt>Importado</dt>
          <dd>{formatDateTime(imp.importedAt)}</dd>
        {/if}
        <dt>Versión</dt>
        <dd>{d.version} de {d.versions.length}</dd>
      </dl>
      {#if pdf}
        <p class="pdf-file">Línea del extracto{pdf.file ? ` (${pdf.file})` : ''}:</p>
        <pre class="raw">{pdf.line}</pre>
      {/if}
      {#if previousVersions.length > 0}
        <details>
          <summary
            ><ChevronDown size={14} /> Versiones anteriores ({previousVersions.length})</summary
          >
          {#each previousVersions as v (v.version)}
            <div class="version">
              <p>
                <strong>Versión {v.version}</strong>
                {#if v.import}· {formatDateTime(v.import.importedAt)}{/if}
              </p>
              <p class="muted">
                {v.concept} · {formatCurrency(v.amount)}
                {#if v.counterpartName}· {v.counterpartName}{/if}
                {#if v.reason}· {v.reason}{/if}
              </p>
            </div>
          {/each}
        </details>
      {/if}
      <details>
        <summary><ChevronDown size={14} /> JSON del banco</summary>
        <pre class="raw">{prettyRaw(d.raw)}</pre>
      </details>
    </section>
  {/if}
</aside>

<style>
  .panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: var(--z-fixed);
    width: min(32rem, 100vw);
    overflow-y: auto;
    background: var(--color-surface);
    border-left: 1px solid var(--color-border);
    box-shadow: var(--shadow-xl);
    display: flex;
    flex-direction: column;
  }

  .panel-header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--spacing-2);
    padding: var(--spacing-3) var(--spacing-4);
    background: var(--color-surface);
    border-bottom: 1px solid var(--color-border);
  }

  .nav {
    display: flex;
    gap: var(--spacing-1);
  }

  .tx {
    flex: 1;
    color: var(--color-text-tertiary);
    font-size: var(--font-size-sm);
    font-variant-numeric: tabular-nums;
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-base);
    background: var(--color-surface);
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--color-neutral-100);
  }

  .icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  section {
    padding: var(--spacing-4);
    border-bottom: 1px solid var(--color-border);
  }

  h3 {
    margin: 0 0 var(--spacing-3);
    font-size: var(--font-size-xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--color-text-tertiary);
  }

  .summary p {
    margin: 0;
  }

  .concept {
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .amount {
    font-size: var(--font-size-2xl);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
    color: var(--color-text-primary);
  }

  .amount.positive {
    color: var(--color-success);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--spacing-2);
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  .badge {
    display: inline-flex;
    padding: 0 var(--spacing-2);
    border-radius: var(--radius-full);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-medium);
    background: var(--color-neutral-100);
    color: var(--color-text-secondary);
  }

  .badge.status-classified {
    background: var(--color-neutral-100);
    color: var(--color-success);
  }

  .badge.status-classified_low {
    background: var(--color-neutral-100);
    color: var(--color-warning);
  }

  .badge.status-pending,
  .badge.status-stale_manual {
    background: var(--color-neutral-100);
    color: var(--color-error);
  }

  .lines {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-2);
  }

  .line {
    padding: var(--spacing-2) var(--spacing-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-base);
  }

  .line.low {
    border-color: var(--color-warning);
  }

  .line-main {
    display: flex;
    justify-content: space-between;
    gap: var(--spacing-2);
    font-weight: var(--font-weight-medium);
  }

  .line-meta,
  .line-link {
    display: flex;
    flex-wrap: wrap;
    gap: var(--spacing-1);
    font-size: var(--font-size-xs);
    color: var(--color-text-secondary);
  }

  .line-link {
    color: var(--color-primary-700);
  }

  .num {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .hint {
    margin-top: var(--spacing-3);
    padding: var(--spacing-2) var(--spacing-3);
    background: var(--color-surface-alt);
    border-radius: var(--radius-base);
    font-size: var(--font-size-sm);
  }

  .hint p {
    margin: 0;
  }

  .hint-title {
    font-size: var(--font-size-xs);
    color: var(--color-text-tertiary);
  }

  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--spacing-1) var(--spacing-3);
    margin: 0;
    font-size: var(--font-size-sm);
  }

  dt {
    color: var(--color-text-tertiary);
  }

  dd {
    margin: 0;
    color: var(--color-text-primary);
    overflow-wrap: anywhere;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .small {
    font-size: var(--font-size-xs);
  }

  details {
    margin-top: var(--spacing-3);
  }

  summary {
    display: flex;
    align-items: center;
    gap: var(--spacing-1);
    cursor: pointer;
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .pdf-file {
    margin: var(--spacing-3) 0 0;
    font-size: var(--font-size-xs);
    color: var(--color-text-tertiary);
  }

  .version {
    margin-top: var(--spacing-2);
    font-size: var(--font-size-sm);
  }

  .version p {
    margin: 0;
  }

  .raw {
    margin: var(--spacing-2) 0 0;
    padding: var(--spacing-2);
    max-height: 20rem;
    overflow: auto;
    background: var(--color-neutral-50);
    border-radius: var(--radius-base);
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    white-space: pre;
  }

  .muted {
    color: var(--color-text-tertiary);
  }

  .state {
    display: flex;
    align-items: center;
    gap: var(--spacing-2);
    padding: var(--spacing-4);
    color: var(--color-text-secondary);
  }

  .state.error {
    color: var(--color-error);
  }
</style>
