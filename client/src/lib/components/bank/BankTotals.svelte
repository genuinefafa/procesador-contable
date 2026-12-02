<script lang="ts">
  /**
   * Totals of the filtered movements: per class (internal and refunds apart,
   * they are not income or expense), pending, and opening/closing balance.
   */
  import { formatCurrency } from '$lib/formatters';
  import type { BankTotals } from '$lib/utils/bank';

  interface Props {
    totals: BankTotals;
    /** Human label of the period, for the balance caption */
    period: string;
  }

  let { totals, period }: Props = $props();
</script>

<section class="totals" aria-label="Totales">
  <div class="group">
    <div class="tile">
      <span class="tile-label">Ingresos</span>
      <span class="tile-value positive">{formatCurrency(totals.byClass.income)}</span>
    </div>
    <div class="tile">
      <span class="tile-label">Egresos</span>
      <span class="tile-value">{formatCurrency(totals.byClass.expense)}</span>
    </div>
    <div class="tile">
      <span class="tile-label">Impuestos a cuenta</span>
      <span class="tile-value">{formatCurrency(totals.byClass.tax_credit)}</span>
    </div>
  </div>

  <div class="group apart" aria-label="No suman como ingreso o egreso">
    <div class="tile">
      <span class="tile-label">Devoluciones</span>
      <span class="tile-value">{formatCurrency(totals.byClass.refund)}</span>
    </div>
    <div class="tile">
      <span class="tile-label">Internos</span>
      <span class="tile-value">{formatCurrency(totals.byClass.internal)}</span>
    </div>
    {#if totals.unclassified.count > 0}
      <div class="tile">
        <span class="tile-label">Sin clasificar ({totals.unclassified.count})</span>
        <span class="tile-value error">{formatCurrency(totals.unclassified.amount)}</span>
      </div>
    {/if}
  </div>

  <div class="group">
    <div class="tile">
      <span class="tile-label">Saldo inicial</span>
      <span class="tile-value">{formatCurrency(totals.opening)}</span>
    </div>
    <div class="tile">
      <span class="tile-label">Saldo final</span>
      <span class="tile-value">{formatCurrency(totals.closing)}</span>
    </div>
  </div>
  <p class="caption">
    {totals.count} movimientos en {period}. Los saldos son los del primer y el último movimiento del
    filtro.
  </p>
</section>

<style>
  .totals {
    display: flex;
    flex-wrap: wrap;
    gap: var(--spacing-3);
    margin-bottom: var(--spacing-4);
  }

  .group {
    display: flex;
    flex-wrap: wrap;
    gap: var(--spacing-px, 1px);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-border);
    overflow: hidden;
  }

  .group.apart .tile {
    background: var(--color-surface-alt);
  }

  .tile {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-1);
    min-width: 9rem;
    padding: var(--spacing-2) var(--spacing-3);
    background: var(--color-surface);
  }

  .tile-label {
    font-size: var(--font-size-xs);
    color: var(--color-text-tertiary);
  }

  .tile-value {
    font-size: var(--font-size-lg);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
    color: var(--color-text-primary);
  }

  .positive {
    color: var(--color-success);
  }

  .error {
    color: var(--color-error);
  }

  .caption {
    flex-basis: 100%;
    margin: 0;
    font-size: var(--font-size-xs);
    color: var(--color-text-tertiary);
  }
</style>
