/**
 * Pure helpers for /banco: URL filters, local filtering, totals per class and
 * the month grouping of the table. Amounts are summed in cents.
 */

import type {
  BankLine,
  BankLineClass,
  BankLineOrigin,
  BankMovement,
  BankMovementStatus,
} from '$lib/services/BankService.types';
import { parsePeriod, quarterRange, resolvePeriodKey } from './dashboard';

// ============================================================================
// Labels
// ============================================================================

export const STATUS_LABELS: Record<BankMovementStatus, string> = {
  classified: 'Clasificado',
  classified_low: 'Confianza baja',
  pending: 'Pendiente',
  stale_manual: 'Manual desactualizada',
  superseded: 'Reemplazado',
};

/** Statuses offered in the filter (superseded rows are not listed). */
export const FILTER_STATUSES: BankMovementStatus[] = [
  'classified',
  'classified_low',
  'pending',
  'stale_manual',
];

export const ORIGIN_LABELS: Record<BankLineOrigin, string> = {
  rule: 'Regla',
  loan: 'Préstamo',
  invoice: 'FCE',
  fci: 'FCI',
  sheet: 'Planilla',
  manual: 'A mano',
};

export const SOURCE_LABELS = {
  icbc_api: 'API del banco',
  icbc_pdf_converted: 'PDF convertido',
} as const;

// ============================================================================
// Filters (URL is the source of truth)
// ============================================================================

export interface BankFilters {
  period: string;
  status: BankMovementStatus | null;
  cls: BankLineClass | null;
  cat: string | null;
  q: string;
}

const CLASSES: BankLineClass[] = ['income', 'expense', 'internal', 'tax_credit', 'refund'];

/**
 * Filters from the query string. Without `period`, the year of the latest
 * movement (`now`) is used.
 */
export function parseBankFilters(params: URLSearchParams, now: Date = new Date()): BankFilters {
  const status = params.get('status') as BankMovementStatus | null;
  const cls = params.get('class') as BankLineClass | null;
  return {
    period: resolvePeriodKey(params.get('period'), now),
    status: status && status in STATUS_LABELS ? status : null,
    cls: cls && CLASSES.includes(cls) ? cls : null,
    cat: params.get('cat') || null,
    q: params.get('q') ?? '',
  };
}

/** Query string for the filters; `mov` is kept when given. */
export function bankFiltersQuery(filters: BankFilters, mov?: number | null): string {
  const params = new URLSearchParams();
  params.set('period', filters.period);
  if (filters.status) params.set('status', filters.status);
  if (filters.cls) params.set('class', filters.cls);
  if (filters.cat) params.set('cat', filters.cat);
  if (filters.q) params.set('q', filters.q);
  if (mov != null) params.set('mov', String(mov));
  return `?${params.toString()}`;
}

/** Inclusive [from, to] (YYYY-MM-DD) of a period key. */
export function periodBounds(key: string): { from: string; to: string } | null {
  const p = parsePeriod(key);
  if (!p) return null;
  if (p.kind === 'quarter') return quarterRange(p.year, p.quarter ?? 1);
  if (p.kind === 'month') {
    const m = `${p.year}-${String(p.month).padStart(2, '0')}`;
    return { from: `${m}-01`, to: `${m}-31` };
  }
  return { from: `${p.year}-01-01`, to: `${p.year}-12-31` };
}

const normalize = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function searchText(m: BankMovement): string {
  return normalize(
    [
      m.concept,
      m.counterpartName,
      m.counterpartTaxId,
      m.reason,
      m.ticket,
      m.sheetHint?.description,
      m.sheetHint?.bankDescription,
      ...m.lines.map((l) => l.description),
    ]
      .filter(Boolean)
      .join(' ')
  );
}

/** Movements of the period that match every filter, in bank order. */
export function filterMovements(movements: BankMovement[], filters: BankFilters): BankMovement[] {
  const bounds = periodBounds(filters.period);
  const terms = normalize(filters.q).split(/\s+/).filter(Boolean);
  // CUITs are stored as digits: "30-12345678-9" must find them too
  const digits = filters.q.replace(/\D/g, '');
  return movements.filter((m) => {
    if (bounds && (m.date < bounds.from || m.date > bounds.to)) return false;
    if (filters.status && m.status !== filters.status) return false;
    if (filters.cls && !m.lines.some((l) => l.class === filters.cls)) return false;
    if (filters.cat && !m.lines.some((l) => l.category === filters.cat)) return false;
    if (terms.length > 0) {
      const text = searchText(m);
      const byTerms = terms.every((t) => text.includes(t));
      const byCuit = digits.length >= 8 && (m.counterpartTaxId ?? '').includes(digits);
      if (!byTerms && !byCuit) return false;
    }
    return true;
  });
}

// ============================================================================
// Totals
// ============================================================================

const cents = (n: number): number => Math.round(n * 100);

export interface BankTotals {
  /** Per class, from the lines (signed like the bank: debits negative). */
  byClass: Record<BankLineClass, number>;
  /** Movements without lines (pending): count and signed amount. */
  unclassified: { count: number; amount: number };
  count: number;
  /** Balance before the first movement and after the last one; null if empty. */
  opening: number | null;
  closing: number | null;
}

/** `movements` must be in bank order (the API order). */
export function computeTotals(movements: BankMovement[]): BankTotals {
  const byClass = Object.fromEntries(CLASSES.map((c) => [c, 0])) as Record<BankLineClass, number>;
  let pendingCount = 0;
  let pendingCents = 0;
  for (const m of movements) {
    if (m.lines.length === 0) {
      pendingCount++;
      pendingCents += cents(m.amount);
      continue;
    }
    for (const l of m.lines) byClass[l.class] += cents(l.amount);
  }
  const first = movements[0];
  const last = movements.at(-1);
  return {
    byClass: Object.fromEntries(Object.entries(byClass).map(([k, v]) => [k, v / 100])) as Record<
      BankLineClass,
      number
    >,
    unclassified: { count: pendingCount, amount: pendingCents / 100 },
    count: movements.length,
    opening: first ? (cents(first.balance) - cents(first.amount)) / 100 : null,
    closing: last ? last.balance : null,
  };
}

// ============================================================================
// Table
// ============================================================================

export interface MonthGroup {
  /** YYYY-MM */
  month: string;
  /** Newest first */
  movements: BankMovement[];
  /** Balance after the last movement of the month (within the filter). */
  closing: number;
}

/** Groups (bank-ordered) movements by month, newest month and movement first. */
export function groupByMonth(movements: BankMovement[]): MonthGroup[] {
  const groups = new Map<string, BankMovement[]>();
  for (const m of movements) {
    const month = m.date.slice(0, 7);
    const list = groups.get(month) ?? [];
    list.push(m);
    groups.set(month, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([month, list]) => ({
      month,
      movements: [...list].reverse(),
      closing: list.at(-1)!.balance,
    }));
}

/** The movement before and after `transactionNumber` in display order (newest first). */
export function neighbors(
  movements: BankMovement[],
  transactionNumber: number
): { prev: number | null; next: number | null } {
  const display = [...movements].reverse();
  const i = display.findIndex((m) => m.transactionNumber === transactionNumber);
  if (i < 0) return { prev: null, next: null };
  return {
    prev: display[i - 1]?.transactionNumber ?? null,
    next: display[i + 1]?.transactionNumber ?? null,
  };
}

/** Classification cell: the category, or "N líneas" with their classes. */
export function classificationSummary(
  lines: Pick<BankLine, 'class' | 'category'>[],
  categoryLabels: Map<string, string>,
  classLabels: Map<string, string>
): { label: string; detail: string | null } {
  if (lines.length === 0) return { label: 'Sin clasificar', detail: null };
  if (lines.length === 1) {
    const l = lines[0]!;
    return {
      label: categoryLabels.get(l.category) ?? l.category,
      detail: classLabels.get(l.class) ?? l.class,
    };
  }
  const classes = [...new Set(lines.map((l) => classLabels.get(l.class) ?? l.class))];
  return { label: `${lines.length} líneas`, detail: classes.join(', ') };
}
