<script lang="ts">
  /**
   * FilterSelect - compact Melt UI Select for filter bars (string keys).
   *
   * Same look as CategorySelect: highlighted when it has a value, with a
   * button to clear it when `clearable`. Its height matches `Button size="sm"`
   * so a filter bar lines up.
   *
   * @example
   * ```svelte
   * <FilterSelect
   *   label="Estado"
   *   placeholder="Todos los estados"
   *   options={[{ value: 'pending', label: 'Pendiente' }]}
   *   value={status}
   *   clearable
   *   onchange={(v) => setStatus(v)}
   * />
   * ```
   */
  import { Select as SelectBuilder } from 'melt/builders';
  import { Check, ChevronDown, X } from '$lib/components/icons';
  import SelectDropdown from './SelectDropdown.svelte';

  interface Option {
    value: string;
    label: string;
  }

  interface Props {
    /** Accessible name of the control */
    label: string;
    options: Option[];
    value: string | null;
    /** Shown when there is no value */
    placeholder?: string;
    /** Shows a button that sets the value back to null */
    clearable?: boolean;
    onchange: (value: string | null) => void;
  }

  let { label, options, value, placeholder = '--', clearable = false, onchange }: Props = $props();

  // Avoid reporting the programmatic sync as a user change
  let syncing = false;

  const select = new SelectBuilder<string>({
    sameWidth: false,
    onValueChange: (next) => {
      if (!syncing) onchange(next ?? null);
    },
  });

  $effect(() => {
    const target = value ?? undefined;
    if (select.value !== target) {
      syncing = true;
      select.value = target;
      syncing = false;
    }
  });

  const selected = $derived(options.find((o) => o.value === value));

  function clear(event: Event) {
    event.stopPropagation();
    event.preventDefault();
    onchange(null);
  }
</script>

<div class="filter-select">
  <button
    {...select.trigger}
    class="trigger"
    class:has-value={clearable && value !== null}
    aria-label="{label}: {selected?.label ?? placeholder}"
  >
    <span class="trigger-text">{selected?.label ?? placeholder}</span>
    {#if clearable && value !== null}
      <span
        role="button"
        class="clear-btn"
        onclick={clear}
        onkeydown={(e) => e.key === 'Enter' && clear(e)}
        aria-label="Quitar {label.toLowerCase()}"
        tabindex={-1}
      >
        <X size={10} />
      </span>
    {:else}
      <span class="chevron"><ChevronDown size={14} /></span>
    {/if}
  </button>

  <SelectDropdown contentAttrs={select.content} maxWidth="max(var(--melt-invoker-width), 250px)">
    {#each options as opt (opt.value)}
      <div
        {...select.getOption(opt.value, opt.label)}
        class="select-option"
        class:selected={select.isSelected(opt.value)}
      >
        <span class="option-text">{opt.label}</span>
        {#if select.isSelected(opt.value)}
          <span class="selected-indicator"><Check size={14} /></span>
        {/if}
      </div>
    {/each}
  </SelectDropdown>
</div>

<style>
  .filter-select {
    display: inline-flex;
  }

  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--spacing-2);
    height: var(--spacing-8);
    padding: 0 var(--spacing-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    color: var(--color-text-primary);
    font-family: var(--font-sans);
    font-size: var(--font-size-sm);
    white-space: nowrap;
    cursor: pointer;
    transition: all var(--transition-base);
  }

  .trigger:hover {
    border-color: var(--color-primary-400);
    background: var(--color-surface-alt);
  }

  .trigger:focus-visible {
    outline: 2px solid var(--color-primary-500);
    outline-offset: 2px;
  }

  .trigger.has-value {
    border-color: var(--color-primary-200);
    background: var(--color-primary-50);
  }

  .trigger-text {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chevron {
    display: inline-flex;
    color: var(--color-text-tertiary);
    flex-shrink: 0;
  }

  .clear-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--spacing-4);
    height: var(--spacing-4);
    border-radius: var(--radius-full);
    background: var(--color-primary-200);
    color: var(--color-primary-700);
    cursor: pointer;
    transition: all var(--transition-fast);
    flex-shrink: 0;
  }

  .clear-btn:hover {
    background: var(--color-primary-300);
    color: var(--color-primary-900);
  }

  .select-option {
    display: flex;
    align-items: center;
    gap: var(--spacing-2);
    padding: var(--spacing-2) var(--spacing-3);
    border-radius: var(--radius-sm);
    font-size: var(--font-size-sm);
    cursor: pointer;
    transition: background-color var(--transition-base);
  }

  .select-option:hover {
    background: var(--color-surface-alt);
  }

  .select-option[data-highlighted] {
    background: var(--color-primary-50);
  }

  .select-option.selected {
    background: var(--color-primary-100);
    font-weight: var(--font-weight-medium);
  }

  .option-text {
    flex: 1;
  }

  .selected-indicator {
    display: inline-flex;
    color: var(--color-primary-600);
  }
</style>
