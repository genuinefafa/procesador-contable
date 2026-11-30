/**
 * Runs the classifier against the DB: recomputes automatic lines, keeps manual
 * ones and builds the coverage summary. Shared by the script and the API.
 */

import { getDb } from '../database/db.js';
import { BankRepository } from '../database/repositories/bank.js';
import { WithholdingRepository } from '../database/repositories/withholding.js';
import { BankSheetRepository } from '../database/repositories/bank-sheet.js';
import { BankSilverRepository } from '../database/repositories/bank-silver.js';
import type { BankMovement, BankMovementLine, NewBankMovementLine } from '../database/schema.js';
import {
  classifyMovements,
  conceptInfo,
  groupBy,
  loadBankRules,
  movementKey,
  type BankRules,
  type ClassifiableMovement,
  type WithholdingStats,
} from './bank-classify.service.js';

export type MovementStatus =
  | 'classified'
  | 'classified_low'
  | 'pending'
  | 'stale_manual'
  | 'superseded';

export interface ClassifySummary {
  dry: boolean;
  /** Automatic lines were written (false for dry runs and when sums do not match). */
  persisted: boolean;
  movements: number;
  classified: number;
  pending: number;
  /** Per year and class: count and amount in cents. */
  byYear: Record<string, Record<string, { count: number; cents: number }>>;
  /** Pending grouped by concept family (top 20). */
  pendingByFamily: Array<{ family: string; count: number; cents: number }>;
  staleManual: Array<{ account: string; transactionNumber: number; version: number }>;
  /** Movements with a low confidence line (sheet category only), by year and family. */
  classifiedLow: {
    total: number;
    byYear: Record<string, number>;
    byFamily: Array<{ family: string; count: number }>;
  };
  /** Transfers decided with sheet hints: counts by family and via. */
  sheet: Array<{ family: string; via: string; count: number }>;
  /** Refunds (devoluciones) that would have been payroll, by year. */
  refundOverPayrollByYear: Record<string, number>;
  /** Withholding split coverage (certificates). */
  withholdings: WithholdingStats;
  /** Movements whose automatic lines do not add up (must be empty). */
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
  lines: Pick<BankMovementLine, 'origin' | 'version' | 'confidence'>[]
): MovementStatus {
  if (lines.length === 0) return 'pending';
  const manualStale = lines.some((l) => l.origin === 'manual' && l.version < movement.version);
  if (manualStale) return 'stale_manual';
  return lines.some((l) => l.confidence === 'low') ? 'classified_low' : 'classified';
}

type Db = ReturnType<typeof getDb>;

function sheetCounts(
  items: Array<{ family: string; via: string }>
): Array<{ family: string; via: string; count: number }> {
  const map = new Map<string, { family: string; via: string; count: number }>();
  for (const i of items) {
    const e = map.get(`${i.family}|${i.via}`) ?? { family: i.family, via: i.via, count: 0 };
    e.count++;
    map.set(`${i.family}|${i.via}`, e);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

function refundByYear(items: Array<{ date: string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) out[i.date.slice(0, 4)] = (out[i.date.slice(0, 4)] ?? 0) + 1;
  return out;
}

/** Reads and writes happen in one transaction so the recompute sees a consistent state. */
export function runClassification(
  options: { dry?: boolean; rules?: BankRules } = {}
): ClassifySummary {
  return getDb().transaction((tx) => classifyIn(tx as unknown as Db, options));
}

function classifyIn(db: Db, options: { dry?: boolean; rules?: BankRules }): ClassifySummary {
  const dry = options.dry ?? false;
  const rules = options.rules ?? loadBankRules();
  const bank = new BankRepository(db);
  const silver = new BankSilverRepository(db);

  const movements = bank.listMovements();
  const manual = silver.listManualLines();
  const usedInvoiceIds = new Set(
    manual.flatMap((l) => (l.issuedInvoiceId ? [l.issuedInvoiceId] : []))
  );

  const manualLinesByKey = new Map(
    [...groupBy(manual, (l) => movementKey(l.account, l.transactionNumber))].map(([k, ls]) => [
      k,
      ls.map((l) => ({ category: l.category, cents: Math.round(l.amount * 100) })),
    ])
  );
  const result = classifyMovements(movements.map(toClassifiable), {
    manualLines: manualLinesByKey,
    rules,
    loans: silver.listLoans(),
    invoices: silver.listIssuedInvoices(),
    withholdings: new WithholdingRepository(db).list(),
    hints: new Map(
      new BankSheetRepository(db).list().map((h) => [
        movementKey(h.account, h.transactionNumber),
        {
          description: h.sheetDescription,
          bankDescription: h.sheetBankDescription,
          cat: h.sheetCat,
        },
      ])
    ),
    usedInvoiceIds,
  });

  const summary: ClassifySummary = {
    dry,
    persisted: false,
    movements: movements.length,
    classified: 0,
    pending: 0,
    byYear: {},
    pendingByFamily: [],
    classifiedLow: { total: 0, byYear: {}, byFamily: [] },
    withholdings: result.withholdings,
    sheet: sheetCounts(result.sheet),
    refundOverPayrollByYear: refundByYear(result.refundOverPayroll),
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
  const lowFamilies = new Map<string, number>();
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
      for (const l of manualLines) add(year, l.class, Math.round(l.amount * 100));
      continue;
    }
    const lines = result.lines.get(key);
    if (!lines) {
      summary.pending++;
      continue;
    }
    summary.classified++;
    if (lines.some((l) => l.confidence === 'low')) {
      const low = summary.classifiedLow;
      low.total++;
      low.byYear[year] = (low.byYear[year] ?? 0) + 1;
      lowFamilies.set(
        conceptInfo(m.concept).family,
        (lowFamilies.get(conceptInfo(m.concept).family) ?? 0) + 1
      );
    }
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
        confidence: l.confidence,
      });
    }
  }

  // Loan errors are already counted as pending above (they have no lines).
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

  summary.classifiedLow.byFamily = [...lowFamilies.entries()]
    .map(([family, count]) => ({ family, count }))
    .sort((a, b) => b.count - a.count);

  if (!dry && summary.mismatches.length === 0) {
    silver.replaceAutoLines(toInsert);
    summary.persisted = true;
  }
  return summary;
}
