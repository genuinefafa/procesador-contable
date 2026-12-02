<script lang="ts">
  /**
   * Bank movements by month (newest first), with the closing balance on each
   * month separator and a status mark per row.
   */
  import { FileText } from '$lib/components/icons';
  import { formatCurrency, formatCuit, formatDateShort } from '$lib/formatters';
  import type { BankMovement } from '$lib/services/BankService.types';
  import { classificationSummary, STATUS_LABELS, type MonthGroup } from '$lib/utils/bank';
  import { monthName } from '$lib/utils/dashboard';

  interface Props {
    groups: MonthGroup[];
    selected: number | null;
    categoryLabels: Map<string, string>;
    classLabels: Map<string, string>;
    onselect: (transactionNumber: number) => void;
  }

  let { groups, selected, categoryLabels, classLabels, onselect }: Props = $props();

  function monthTitle(month: string): string {
    const name = monthName(Number(month.slice(5, 7)));
    return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${month.slice(0, 4)}`;
  }

  function counterpart(m: BankMovement): string {
    return m.counterpartName ?? (m.counterpartTaxId ? formatCuit(m.counterpartTaxId) : '');
  }
</script>

<div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th class="col-status"><span class="visually-hidden">Estado</span></th>
        <th class="col-date">Fecha</th>
        <th>Concepto</th>
        <th>Contraparte</th>
        <th class="num">Importe</th>
        <th class="num">Saldo</th>
        <th>Clasificación</th>
      </tr>
    </thead>
    {#each groups as group (group.month)}
      <tbody>
        <tr class="month-row">
          <th colspan="7" scope="rowgroup">
            <div class="month-head">
              <span class="month-title">{monthTitle(group.month)}</span>
              <span class="month-count">{group.movements.length} movimientos</span>
              <span class="month-balance">
                Saldo de cierre <strong>{formatCurrency(group.closing)}</strong>
              </span>
            </div>
          </th>
        </tr>
        {#each group.movements as m (m.transactionNumber)}
          {@const summary = classificationSummary(m.lines, categoryLabels, classLabels)}
          <tr
            class="row"
            class:selected={selected === m.transactionNumber}
            onclick={() => onselect(m.transactionNumber)}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onselect(m.transactionNumber);
              }
            }}
            tabindex="0"
            aria-selected={selected === m.transactionNumber}
          >
            <td class="col-status">
              <span class="marks">
                {#if m.status !== 'classified'}
                  <span
                    class="dot status-{m.status}"
                    data-tooltip={STATUS_LABELS[m.status]}
                    aria-label={STATUS_LABELS[m.status]}
                  ></span>
                {/if}
                {#if m.source === 'icbc_pdf_converted'}
                  <span
                    class="pdf"
                    data-tooltip="Convertido desde el PDF del extracto"
                    aria-label="Convertido desde el PDF del extracto"
                  >
                    <FileText size={12} />
                  </span>
                {/if}
              </span>
            </td>
            <td class="col-date">{formatDateShort(m.date)}</td>
            <td class="concept">{m.concept}</td>
            <td class="counterpart">{counterpart(m)}</td>
            <td class="num" class:positive={m.amount > 0}>{formatCurrency(m.amount)}</td>
            <td class="num muted">{formatCurrency(m.balance)}</td>
            <td class="classification">
              <span class:pending={m.lines.length === 0}>{summary.label}</span>
              {#if summary.detail}<span class="muted small">{summary.detail}</span>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    {/each}
  </table>
</div>

<style>
  .table-wrap {
    overflow-x: auto;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--font-size-sm);
  }

  thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--color-surface-alt);
    text-align: left;
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-secondary);
    padding: var(--spacing-2) var(--spacing-3);
    border-bottom: 1px solid var(--color-border);
    white-space: nowrap;
  }

  td {
    padding: var(--spacing-2) var(--spacing-3);
    border-bottom: 1px solid var(--color-border);
    vertical-align: top;
  }

  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .positive {
    color: var(--color-success);
  }

  .muted {
    color: var(--color-text-tertiary);
  }

  .small {
    font-size: var(--font-size-xs);
  }

  .month-row th {
    padding: var(--spacing-6) var(--spacing-3) var(--spacing-2);
    background: var(--color-surface);
    border-bottom: 2px solid var(--color-border);
    text-align: left;
    font-weight: var(--font-weight-normal);
  }

  tbody:first-of-type .month-row th {
    padding-top: var(--spacing-4);
  }

  .month-head {
    display: flex;
    align-items: baseline;
    gap: var(--spacing-3);
  }

  .month-title {
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-primary);
  }

  .month-count {
    font-size: var(--font-size-xs);
    color: var(--color-text-tertiary);
  }

  .month-balance {
    margin-left: auto;
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .month-balance strong {
    color: var(--color-text-primary);
    font-weight: var(--font-weight-semibold);
  }

  .row {
    cursor: pointer;
    transition: background var(--transition-fast);
  }

  .row:hover {
    background: var(--color-primary-50);
  }

  .row:focus-visible {
    outline: 2px solid var(--color-primary-500);
    outline-offset: -2px;
  }

  .row.selected {
    background: var(--color-primary-100);
  }

  .col-status {
    width: 2.5rem;
    padding-right: 0;
  }

  .col-date {
    white-space: nowrap;
  }

  .concept {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    white-space: nowrap;
  }

  .counterpart {
    max-width: 16rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .classification {
    display: flex;
    flex-direction: column;
    min-width: 10rem;
  }

  .classification .pending {
    color: var(--color-error);
  }

  .marks {
    display: inline-flex;
    align-items: center;
    gap: var(--spacing-1);
    color: var(--color-text-tertiary);
  }

  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: var(--radius-full);
  }

  .status-classified_low {
    background: var(--color-warning);
  }

  .status-pending,
  .status-stale_manual {
    background: var(--color-error);
  }

  .dot,
  .pdf {
    position: relative;
    cursor: default;
  }

  /* CSS tooltip (preferred over native title) */
  [data-tooltip]:hover::after {
    content: attr(data-tooltip);
    position: absolute;
    bottom: calc(100% + var(--spacing-1));
    left: 0;
    z-index: var(--z-tooltip);
    width: max-content;
    max-width: var(--tooltip-max-width);
    padding: var(--spacing-1) var(--spacing-2);
    border-radius: var(--radius-base);
    background: var(--color-neutral-900);
    color: var(--color-surface);
    font-size: var(--font-size-xs);
    line-height: 1.4;
    pointer-events: none;
    box-shadow: var(--shadow-md);
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
