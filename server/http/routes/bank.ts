/**
 * Hono router for /api/bank: bronze bank movements (ICBC API JSON).
 */

import { Hono } from 'hono';

import { accountFromPath } from '@shared/bank';

import {
  BankLinesParamsSchema,
  BankLinesPutSchema,
  BankMovementsQuerySchema,
} from '../../contracts/bank';
import { formatZodError } from '../../contracts';
import { BankRepository } from '../../database/repositories/bank';
import { BankSheetRepository } from '../../database/repositories/bank-sheet';
import { BankSilverRepository } from '../../database/repositories/bank-silver';
import type { BankMovementLine } from '../../database/schema';
import { toCents } from '../../parsers/icbc-types';
import {
  BANK_CATEGORY_LABELS,
  BANK_CLASS_LABELS,
  isBankCategory,
  isCategoryClassValid,
} from '../../services/bank-categories';
import { groupBy, movementKey } from '../../services/bank-classify.service';
import { movementStatus, runClassification } from '../../services/bank-classify-run.service';
import { BankParseError } from '../../parsers/icbc-types';
import { BankImportService } from '../../services/bank-import.service';

export const bankRouter = new Hono();

// POST /api/bank/imports (multipart: file)
bankRouter.post('/imports', async (c) => {
  const formData = await c.req.formData().catch(() => null);
  const file = formData?.get('file');
  if (!file || typeof file === 'string') {
    return c.json({ success: false, error: 'No se proporcionó archivo' }, 400);
  }
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const result = new BankImportService().importAndStore(bytes);
    // Classify only when bronze changed; manual lines are kept by the classifier.
    let classification = null;
    if (result.newRows + result.changedRows > 0) {
      const summary = runClassification();
      classification = {
        persisted: summary.persisted,
        classified: summary.classified,
        pending: summary.pending,
        classifiedLow: summary.classifiedLow.total,
        staleManual: summary.staleManual.length,
        mismatches: summary.mismatches.length,
      };
    }
    return c.json({ success: true, ...result, classification });
  } catch (error) {
    if (error instanceof BankParseError) {
      return c.json({ success: false, error: error.message }, 400);
    }
    throw error;
  }
});

// GET /api/bank/imports
bankRouter.get('/imports', (c) => {
  const imports = new BankRepository().listImports();
  return c.json({ success: true, count: imports.length, imports });
});

// GET /api/bank/movements?from=&to=&source=&importId=&versions=latest|all&status=
bankRouter.get('/movements', (c) => {
  const parsed = BankMovementsQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    return c.json(formatZodError(parsed.error), 400);
  }
  const { versions, status, ...filters } = parsed.data;
  const rows = new BankRepository().listMovements({
    ...filters,
    allVersions: versions === 'all',
  });
  const byKey = groupBy(new BankSilverRepository().listLines(), (l) =>
    movementKey(l.account, l.transactionNumber)
  );
  const hints = new Map(
    new BankSheetRepository().list().map((h) => [movementKey(h.account, h.transactionNumber), h])
  );
  // Lines and status belong to the latest version only; replaced versions come bare.
  const latest = new Map(
    (versions === 'all' ? new BankRepository().listMovements() : rows).map((m) => [
      movementKey(m.account, m.transactionNumber),
      m.version,
    ])
  );
  const movements = rows
    // `raw` stays out of the list (about 2 MB for the whole window); the detail has it.
    .map(({ raw: _raw, ...m }) => {
      const key = movementKey(m.account, m.transactionNumber);
      const superseded = m.version < (latest.get(key) ?? m.version);
      const all: BankMovementLine[] = superseded ? [] : (byKey.get(key) ?? []);
      // Lines of this version; manual ones of an older version are shown as stale.
      const lines = all.filter((l) => l.version === m.version || l.origin === 'manual');
      const h = hints.get(key);
      return {
        ...m,
        lines,
        status: superseded ? ('superseded' as const) : movementStatus(m, lines),
        sheetHint: h
          ? {
              date: h.sheetDate,
              description: h.sheetDescription,
              bankDescription: h.sheetBankDescription,
              cat: h.sheetCat,
              amount: h.sheetAmount,
            }
          : null,
      };
    })
    .filter((m) => !status || m.status === status);
  return c.json({ success: true, count: movements.length, movements });
});

// GET /api/bank/movements/:account/:transactionNumber (account with dashes instead
// of slashes, e.g. 0001-00000001-01; legacy %2F still accepted): every version with its
// import, the current lines with what they link to, and the sheet hint.
bankRouter.get('/movements/:account/:transactionNumber', (c) => {
  const params = BankLinesParamsSchema.safeParse(c.req.param());
  if (!params.success) {
    return c.json(formatZodError(params.error), 400);
  }
  const { transactionNumber } = params.data;
  const account = accountFromPath(params.data.account);
  const bronze = new BankRepository();
  const versions = bronze
    .listMovements({ allVersions: true })
    .filter((m) => m.account === account && m.transactionNumber === transactionNumber);
  const current = versions.at(-1);
  if (!current) {
    return c.json({ success: false, error: 'Movimiento no encontrado' }, 404);
  }
  const imports = new Map(bronze.listImports().map((i) => [i.id, i]));
  const silver = new BankSilverRepository();
  const lines = silver
    .listLines()
    .filter(
      (l) =>
        l.account === account &&
        l.transactionNumber === transactionNumber &&
        (l.version === current.version || l.origin === 'manual')
    );
  const invoices = new Map(silver.listIssuedInvoices().map((i) => [i.id, i]));
  const installments = new Map(
    silver
      .listLoans()
      .flatMap(({ loan, installments }) =>
        installments.map((i) => [i.id, { loan, installment: i }] as const)
      )
  );
  const hint = new BankSheetRepository()
    .list()
    .find((h) => h.account === account && h.transactionNumber === transactionNumber);
  return c.json({
    success: true,
    movement: {
      ...current,
      status: movementStatus(current, lines),
      versions: versions.map((v) => {
        const imp = imports.get(v.importId);
        return {
          ...v,
          import: imp
            ? { id: imp.id, filename: imp.filename, importedAt: imp.importedAt, source: imp.source }
            : null,
        };
      }),
      lines: lines.map((l) => {
        const invoice = l.issuedInvoiceId != null ? invoices.get(l.issuedInvoiceId) : undefined;
        const inst =
          l.loanInstallmentId != null ? installments.get(l.loanInstallmentId) : undefined;
        return {
          ...l,
          invoice: invoice
            ? {
                id: invoice.id,
                issueDate: invoice.issueDate,
                invoiceType: invoice.invoiceType,
                pointOfSale: invoice.pointOfSale,
                invoiceNumber: invoice.invoiceNumber,
                receiverName: invoice.receiverName,
                total: invoice.total,
              }
            : null,
          installment: inst
            ? {
                id: inst.installment.id,
                number: inst.installment.number,
                dueDate: inst.installment.dueDate,
                loanName: inst.loan.name,
                estimated: inst.installment.estimated,
              }
            : null,
        };
      }),
      sheetHint: hint
        ? {
            date: hint.sheetDate,
            description: hint.sheetDescription,
            bankDescription: hint.sheetBankDescription,
            cat: hint.sheetCat,
            amount: hint.sheetAmount,
          }
        : null,
    },
  });
});

// GET /api/bank/categories
bankRouter.get('/categories', (c) =>
  c.json({
    success: true,
    classes: Object.entries(BANK_CLASS_LABELS).map(([key, label]) => ({ key, label })),
    categories: Object.entries(BANK_CATEGORY_LABELS).map(([key, label]) => ({ key, label })),
  })
);

// PUT /api/bank/movements/:account/:transactionNumber/lines (account with dashes, see GET)
bankRouter.put('/movements/:account/:transactionNumber/lines', async (c) => {
  const params = BankLinesParamsSchema.safeParse(c.req.param());
  if (!params.success) {
    return c.json(formatZodError(params.error), 400);
  }
  const { transactionNumber } = params.data;
  const account = accountFromPath(params.data.account);
  const body: unknown = await c.req.json().catch(() => null);
  const parsed = BankLinesPutSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(formatZodError(parsed.error), 400);
  }
  const movement = new BankRepository()
    .listMovements()
    .find((m) => m.account === account && m.transactionNumber === transactionNumber);
  if (!movement) {
    return c.json({ success: false, error: 'Movimiento no encontrado' }, 404);
  }
  const sum = parsed.data.lines.reduce((s, l) => s + toCents(l.amount), 0);
  if (sum !== toCents(movement.amount)) {
    return c.json(
      {
        success: false,
        error: `Las líneas suman ${sum / 100} y el movimiento ${movement.amount}`,
      },
      400
    );
  }
  const silver = new BankSilverRepository();
  for (const l of parsed.data.lines) {
    if (!isBankCategory(l.category) || !isCategoryClassValid(l.category, l.class)) {
      return c.json(
        { success: false, error: `La categoría ${l.category} no admite la clase ${l.class}` },
        400
      );
    }
    if (l.issuedInvoiceId != null && !silver.invoiceExists(l.issuedInvoiceId)) {
      return c.json({ success: false, error: `La factura ${l.issuedInvoiceId} no existe` }, 400);
    }
    if (l.loanInstallmentId != null && !silver.installmentExists(l.loanInstallmentId)) {
      return c.json({ success: false, error: `La cuota ${l.loanInstallmentId} no existe` }, 400);
    }
  }
  for (const l of parsed.data.lines) {
    if (
      l.issuedInvoiceId != null &&
      silver.linesOfInvoiceElsewhere(l.issuedInvoiceId, account, transactionNumber) > 0
    ) {
      return c.json(
        {
          success: false,
          error: `La factura ${l.issuedInvoiceId} ya está vinculada a otro movimiento`,
        },
        409
      );
    }
  }
  const lines = silver.replaceMovementLines(
    account,
    transactionNumber,
    parsed.data.lines.map((l) => ({
      account,
      transactionNumber,
      version: movement.version,
      class: l.class,
      category: l.category,
      amount: toCents(l.amount) / 100,
      counterpartTaxId: l.counterpartTaxId ?? null,
      description: l.description ?? null,
      issuedInvoiceId: l.issuedInvoiceId ?? null,
      loanInstallmentId: l.loanInstallmentId ?? null,
      origin: 'manual' as const,
      ruleKey: null,
    }))
  );
  return c.json({ success: true, lines });
});

// POST /api/bank/classify
bankRouter.post('/classify', (c) => {
  const summary = runClassification();
  if (!summary.persisted) {
    return c.json(
      { success: false, persisted: false, error: 'Hay movimientos cuyas líneas no suman', summary },
      409
    );
  }
  return c.json({ success: true, persisted: true, summary });
});

// DELETE /api/bank/movements/:account/:transactionNumber/lines (account with dashes): back to automatic
bankRouter.delete('/movements/:account/:transactionNumber/lines', (c) => {
  const params = BankLinesParamsSchema.safeParse(c.req.param());
  if (!params.success) {
    return c.json(formatZodError(params.error), 400);
  }
  const { transactionNumber } = params.data;
  const account = accountFromPath(params.data.account);
  const exists = new BankRepository()
    .listMovements()
    .some((m) => m.account === account && m.transactionNumber === transactionNumber);
  if (!exists) {
    return c.json({ success: false, error: 'Movimiento no encontrado' }, 404);
  }
  new BankSilverRepository().deleteManualLines(account, transactionNumber);
  const summary = runClassification();
  const lines = new BankSilverRepository()
    .listLines()
    .filter((l) => l.account === account && l.transactionNumber === transactionNumber);
  if (!summary.persisted) {
    return c.json({ success: false, persisted: false, summary, lines }, 409);
  }
  return c.json({ success: true, persisted: true, lines });
});
