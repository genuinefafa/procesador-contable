/**
 * Runs the classifier against the DB: recomputes automatic lines, keeps manual
 * ones and builds the coverage summary. Shared by the script and the API.
 */

import { BankRepository } from '../database/repositories/bank.js';
import { BankSilverRepository } from '../database/repositories/bank-silver.js';
import type { BankMovement, BankMovementLine, NewBankMovementLine } from '../database/schema.js';
import {
  classifyMovements,
  groupBy,
  loadBankRules,
  movementKey,
  type BankRules,
  type ClassifiableMovement,
} from './bank-classify.service.js';

export type MovementStatus = 'classified' | 'pending' | 'stale_manual';

export interface ClassifySummary {
  dry: boolean;
  movements: number;
  classified: number;
  pending: number;
  /** Per year and class: count and amount in cents. */
  byYear: Record<string, Record<string, { count: number; cents: number }>>;
  /** Pending grouped by concept family (top 20). */
  pendingByFamily: Array<{ family: string; count: number; cents: number }>;
  staleManual: Array<{ account: string; transactionNumber: number; version: number }>;
  /** Movements whose lines do not add up (must be empty). */
  mismatches: Array<{ account: string; transactionNumber: number; message: string }>;
  errors: Array<{ account: string; transactionNumber: number; message: string }>;
}

export const toClassifiable = (m: BankMovement): ClassifiableMovement => ({
  account: m.account,
  transactionNumber: m.transactionNumber,
  version: m.version,
  date: m.date,
  concept: m.concept,
  amount: m.amount,
  counterpartTaxId: m.counterpartTaxId,
  reason: m.reason,
});

/** Status of a movement given its (current) lines and the manual ones. */
export function movementStatus(
  movement: Pick<BankMovement, 'version'>,
  lines: Pick<BankMovementLine, 'origin' | 'version'>[]
): MovementStatus {
  if (lines.length === 0) return 'pending';
  const manualStale = lines.some((l) => l.origin === 'manual' && l.version < movement.version);
  return manualStale ? 'stale_manual' : 'classified';
}

export function runClassification(
  options: { dry?: boolean; rules?: BankRules } = {}
): ClassifySummary {
  const dry = options.dry ?? false;
  const rules = options.rules ?? loadBankRules();
  const bank = new BankRepository();
  const silver = new BankSilverRepository();

  const movements = bank.listMovements();
  const manual = silver.listManualLines();
  const manualKeys = new Set(manual.map((l) => movementKey(l.account, l.transactionNumber)));
  const usedInvoiceIds = new Set(
    manual.flatMap((l) => (l.issuedInvoiceId ? [l.issuedInvoiceId] : []))
  );

  const auto = movements.filter(
    (m) => !manualKeys.has(movementKey(m.account, m.transactionNumber))
  );
  const result = classifyMovements(auto.map(toClassifiable), {
    rules,
    loans: silver.listLoans(),
    invoices: silver.listIssuedInvoices(),
    usedInvoiceIds,
  });

  const summary: ClassifySummary = {
    dry,
    movements: movements.length,
    classified: 0,
    pending: 0,
    byYear: {},
    pendingByFamily: [],
    staleManual: [],
    mismatches: [],
    errors: result.errors.map((e) => ({
      account: e.movement.account,
      transactionNumber: e.movement.transactionNumber,
      message: e.message,
    })),
  };

  const toInsert: NewBankMovementLine[] = [];
  const add = (year: string, cls: string, cents: number): void => {
    const row = ((summary.byYear[year] ??= {})[cls] ??= { count: 0, cents: 0 });
    row.count++;
    row.cents += cents;
  };

  const families = new Map<string, { count: number; cents: number }>();
  const manualByKey = groupBy(manual, (l) => movementKey(l.account, l.transactionNumber));

  for (const m of movements) {
    const key = movementKey(m.account, m.transactionNumber);
    const year = m.date.slice(0, 4);
    const manualLines = manualByKey.get(key);
    if (manualLines) {
      summary.classified++;
      if (manualLines.some((l) => l.version < m.version)) {
        summary.staleManual.push({
          account: m.account,
          transactionNumber: m.transactionNumber,
          version: m.version,
        });
      }
      const sum = manualLines.reduce((s, l) => s + Math.round(l.amount * 100), 0);
      if (sum !== Math.round(m.amount * 100)) {
        summary.mismatches.push({
          account: m.account,
          transactionNumber: m.transactionNumber,
          message: 'Las líneas manuales no suman el importe',
        });
      }
      for (const l of manualLines) add(year, l.class, Math.round(l.amount * 100));
      continue;
    }
    const lines = result.lines.get(key);
    if (!lines) {
      summary.pending++;
      continue;
    }
    summary.classified++;
    const sum = lines.reduce((s, l) => s + l.cents, 0);
    if (sum !== Math.round(m.amount * 100)) {
      summary.mismatches.push({
        account: m.account,
        transactionNumber: m.transactionNumber,
        message: `Las líneas suman ${sum / 100} y el movimiento ${m.amount}`,
      });
    }
    for (const l of lines) {
      add(year, l.class, l.cents);
      toInsert.push({
        account: m.account,
        transactionNumber: m.transactionNumber,
        version: m.version,
        class: l.class,
        category: l.category,
        amount: l.cents / 100,
        counterpartTaxId: l.counterpartTaxId,
        description: l.description,
        issuedInvoiceId: l.issuedInvoiceId,
        loanInstallmentId: l.loanInstallmentId,
        origin: l.origin,
        ruleKey: l.ruleKey,
      });
    }
  }

  // Loan errors and rule-less movements both count as pending.
  const errorKeys = new Set(summary.errors.map((e) => movementKey(e.account, e.transactionNumber)));
  summary.pending += errorKeys.size;
  for (const p of result.pending) {
    const f = families.get(p.family) ?? { count: 0, cents: 0 };
    f.count++;
    f.cents += Math.round(p.movement.amount * 100);
    families.set(p.family, f);
  }
  summary.pendingByFamily = [...families.entries()]
    .map(([family, v]) => ({ family, ...v }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  if (!dry && summary.mismatches.length === 0) silver.replaceAutoLines(toInsert);
  return summary;
}
