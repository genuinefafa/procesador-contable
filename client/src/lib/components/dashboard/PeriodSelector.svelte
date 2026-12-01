<script lang="ts">
  /**
   * Period picker: kind (year / quarter / month) plus the matching value.
   * Stateless: reports the new period key through `onchange`.
   */
  import Button from '$lib/components/ui/Button.svelte';
  import FilterSelect from '$lib/components/ui/FilterSelect.svelte';
  import {
    buildPeriodKey,
    changePeriodKind,
    monthName,
    parsePeriod,
    type ParsedPeriod,
    type PeriodKind,
  } from '$lib/utils/dashboard';

  interface Props {
    period: string;
    onchange: (key: string) => void;
    /** Overridable for tests */
    now?: Date;
    /** First year offered; by default the last six years */
    minYear?: number;
  }

  let { period, onchange, now = new Date(), minYear }: Props = $props();

  const parsed = $derived(
    parsePeriod(period) ?? { kind: 'year' as PeriodKind, year: now.getFullYear() }
  );

  const KINDS: { kind: PeriodKind; label: string }[] = [
    { kind: 'year', label: 'Año' },
    { kind: 'quarter', label: 'Trimestre' },
    { kind: 'month', label: 'Mes' },
  ];

  // Current year back five years, always including the selected one
  const years = $derived.by(() => {
    const current = now.getFullYear();
    const length = minYear != null ? Math.max(1, current - minYear + 1) : 6;
    const list = Array.from({ length }, (_, i) => current - i);
    if (!list.includes(parsed.year)) list.push(parsed.year);
    return list.sort((a, b) => b - a);
  });

  const QUARTERS = [1, 2, 3, 4].map((q) => ({ value: String(q), label: `${q}.º trimestre` }));
  const MONTHS = Array.from({ length: 12 }, (_, i) => {
    const name = monthName(i + 1);
    return { value: String(i + 1), label: name.charAt(0).toUpperCase() + name.slice(1) };
  });

  function update(next: ParsedPeriod) {
    onchange(buildPeriodKey(next));
  }
</script>

<div class="selector">
  <div class="kinds" role="group" aria-label="Tipo de período">
    {#each KINDS as item (item.kind)}
      <Button
        size="sm"
        variant={parsed.kind === item.kind ? 'primary' : 'secondary'}
        onclick={() => update(changePeriodKind(parsed, item.kind, now))}
      >
        {item.label}
      </Button>
    {/each}
  </div>

  <div class="values">
    <FilterSelect
      label="Año"
      options={years.map((y) => ({ value: String(y), label: String(y) }))}
      value={String(parsed.year)}
      onchange={(v) => v && update({ ...parsed, year: Number(v) })}
    />
    {#if parsed.kind === 'quarter'}
      <FilterSelect
        label="Trimestre"
        options={QUARTERS}
        value={String(parsed.quarter)}
        onchange={(v) => v && update({ ...parsed, quarter: Number(v) })}
      />
    {:else if parsed.kind === 'month'}
      <FilterSelect
        label="Mes"
        options={MONTHS}
        value={String(parsed.month)}
        onchange={(v) => v && update({ ...parsed, month: Number(v) })}
      />
    {/if}
  </div>
</div>

<style>
  .selector {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--spacing-4);
  }

  .kinds {
    display: flex;
    gap: var(--spacing-2);
  }

  .values {
    display: flex;
    flex-wrap: wrap;
    gap: var(--spacing-3);
  }
</style>
