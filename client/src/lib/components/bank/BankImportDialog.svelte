<script lang="ts">
  /**
   * "Cargar JSON": uploads the ICBC movements JSON (from the toolkit or a
   * converted PDF). The server keeps the raw file, imports and classifies.
   */
  import { Dialog, Button } from '$lib/components/ui';
  import { AlertTriangle, CheckCircle, Loader2 } from '$lib/components/icons';
  import { bankService, type BankImportResponse } from '$lib/services/BankService';

  interface Props {
    open?: boolean;
    /** Called after an import that changed something, to reload the list */
    onimported?: () => void;
  }

  let { open = $bindable(false), onimported }: Props = $props();

  let file = $state<File | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let result = $state<BankImportResponse | null>(null);

  function reset() {
    file = null;
    error = null;
    result = null;
  }

  async function submit() {
    if (!file) return;
    busy = true;
    error = null;
    const response = await bankService.importFile(file);
    busy = false;
    if (!response.success || !response.data) {
      error = response.error ?? 'No se pudo importar el archivo.';
      return;
    }
    result = response.data;
    if (result.newRows + result.changedRows > 0) onimported?.();
  }
</script>

<Dialog
  bind:open
  title="Cargar JSON de movimientos"
  description="El JSON de movimientos de ICBC (el que baja el toolkit, o un PDF convertido). Se guarda tal cual en data/bank/icbc/movimientos/, se importa y se clasifica."
  onOpenChange={(value) => {
    if (!value) reset();
  }}
>
  {#if result}
    <div class="result">
      <p class="headline">
        <CheckCircle size={16} />
        {#if result.alreadyImported}
          El archivo ya estaba importado: no hay cambios.
        {:else}
          {result.newRows} nuevos, {result.changedRows} cambiados, {result.knownRows} ya conocidos.
        {/if}
      </p>
      {#if result.classification}
        <p class="muted">
          Clasificación: {result.classification.classified} clasificados,
          {result.classification.pending} pendientes,
          {result.classification.classifiedLow} de confianza baja{#if result.classification.staleManual > 0},
            {result.classification.staleManual} manuales desactualizados{/if}.
        </p>
        {#if !result.classification.persisted}
          <p class="warning">
            <AlertTriangle size={14} />
            El clasificador encontró {result.classification.mismatches} movimientos cuyas líneas no suman:
            no se guardó la clasificación nueva.
          </p>
        {/if}
      {/if}
      {#if result.warnings.length > 0}
        <ul class="warnings">
          {#each result.warnings as w (w)}
            <li><AlertTriangle size={14} /> {w}</li>
          {/each}
        </ul>
      {/if}
      <p class="muted small">Guardado como <code>{result.storedAs}</code></p>
      <div class="actions">
        <Button variant="secondary" onclick={reset}>Cargar otro</Button>
        <Button onclick={() => (open = false)}>Cerrar</Button>
      </div>
    </div>
  {:else}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        type="file"
        accept="application/json,.json"
        disabled={busy}
        onchange={(e) => {
          file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null;
          error = null;
        }}
      />
      {#if error}
        <p class="error"><AlertTriangle size={14} /> {error}</p>
      {/if}
      <div class="actions">
        <Button variant="secondary" onclick={() => (open = false)} disabled={busy}>Cancelar</Button>
        <Button type="submit" disabled={!file || busy}>
          {#if busy}<Loader2 size={16} class="spin" /> Importando…{:else}Importar{/if}
        </Button>
      </div>
    </form>
  {/if}
</Dialog>

<style>
  form,
  .result {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-3);
  }

  .headline,
  .warning,
  .error,
  .warnings li {
    display: flex;
    align-items: flex-start;
    gap: var(--spacing-2);
    margin: 0;
  }

  .headline {
    font-weight: var(--font-weight-medium);
    color: var(--color-text-primary);
  }

  .headline :global(svg) {
    color: var(--color-success);
    flex-shrink: 0;
    margin-top: 2px;
  }

  .warning,
  .warnings li {
    color: var(--color-warning);
  }

  .error {
    color: var(--color-error);
  }

  .warnings {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-1);
    font-size: var(--font-size-sm);
  }

  .muted {
    margin: 0;
    color: var(--color-text-secondary);
  }

  .small {
    font-size: var(--font-size-xs);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--spacing-2);
  }

  :global(.spin) {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
