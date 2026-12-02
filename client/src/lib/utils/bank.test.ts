import { describe, expect, it } from 'vitest';
import type { BankLine, BankMovement } from '$lib/services/BankService.types';
import {
  bankFiltersQuery,
  classificationSummary,
  computeTotals,
  filterMovements,
  groupByMonth,
  neighbors,
  parseBankFilters,
  periodBounds,
  type BankFilters,
} from './bank';

// Fictitious data only (CUITs from CLAUDE.md)
function line(over: Partial<BankLine> = {}): BankLine {
  return {
    id: 1,
    account: 'A',
    transactionNumber: 1,
    version: 1,
    class: 'expense',
    category: 'sueldos',
    amount: -100,
    counterpartTaxId: null,
    description: null,
    issuedInvoiceId: null,
    loanInstallmentId: null,
    origin: 'rule',
    ruleKey: null,
    confidence: 'high',
    createdAt: '2026-01-01 00:00:00',
    ...over,
  };
}

function mov(n: number, over: Partial<BankMovement> = {}): BankMovement {
  return {
    id: n,
    importId: 1,
    source: 'icbc_api',
    account: 'A',
    transactionNumber: n,
    version: 1,
    contentHash: 'h',
    date: '2026-03-10',
    valueDate: null,
    operatedAt: null,
    concept: 'TR. A CTA',
    conceptCode: null,
    ticket: null,
    amount: -100,
    balance: 1000 - 100 * n,
    channel: null,
    counterpartName: 'PERSONA DE PRUEBA',
    counterpartTaxId: '20123456789',
    counterpartCbu: null,
    counterpartBank: null,
    reasonCode: null,
    reason: null,
    lines: [line({ transactionNumber: n })],
    status: 'classified',
    sheetHint: null,
    ...over,
  };
}

const ALL: BankFilters = { period: '2026', status: null, cls: null, cat: null, q: '' };

describe('parseBankFilters / bankFiltersQuery', () => {
  it('round-trips and defaults the period to the given year', () => {
    const now = new Date(2025, 5, 1);
    expect(parseBankFilters(new URLSearchParams(''), now)).toEqual({ ...ALL, period: '2025' });
    const f = parseBankFilters(
      new URLSearchParams('period=2026-03&status=pending&class=income&cat=sueldos&q=luz'),
      now
    );
    expect(f).toEqual({
      period: '2026-03',
      status: 'pending',
      cls: 'income',
      cat: 'sueldos',
      q: 'luz',
    });
    expect(bankFiltersQuery(f, 12)).toBe(
      '?period=2026-03&status=pending&class=income&cat=sueldos&q=luz&mov=12'
    );
  });

  it('drops unknown status and class', () => {
    const f = parseBankFilters(new URLSearchParams('status=x&class=y'), new Date(2026, 0, 1));
    expect(f.status).toBeNull();
    expect(f.cls).toBeNull();
  });
});

describe('periodBounds', () => {
  it('covers years, quarters and months', () => {
    expect(periodBounds('2026')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(periodBounds('2026-Q2')).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(periodBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-31' });
  });
});

describe('filterMovements', () => {
  const list = [
    mov(1, { date: '2025-12-30' }),
    mov(2, { status: 'pending', lines: [] }),
    mov(3, {
      concept: 'TRANS PAG PROV',
      counterpartName: 'EMPRESA DE PRUEBA',
      counterpartTaxId: '30123456789',
      amount: 500,
      lines: [line({ class: 'income', category: 'cobros.servicios', amount: 500 })],
    }),
  ];
  const ids = (f: Partial<BankFilters>) =>
    filterMovements(list, { ...ALL, ...f }).map((m) => m.transactionNumber);

  it('filters by period, status, class and category', () => {
    expect(ids({})).toEqual([2, 3]);
    expect(ids({ period: '2025' })).toEqual([1]);
    expect(ids({ status: 'pending' })).toEqual([2]);
    expect(ids({ cls: 'income' })).toEqual([3]);
    expect(ids({ cat: 'sueldos' })).toEqual([]);
  });

  it('searches text without accents and CUITs with dashes', () => {
    expect(ids({ q: 'empresa prueba' })).toEqual([3]);
    expect(ids({ q: 'pág' })).toEqual([3]);
    expect(ids({ q: '30-12345678-9' })).toEqual([3]);
  });
});

describe('computeTotals', () => {
  it('sums lines per class in cents and keeps pending apart', () => {
    const t = computeTotals([
      mov(1, {
        amount: -0.3,
        balance: 999.7,
        lines: [
          line({ amount: -0.1 }),
          line({ class: 'tax_credit', category: 'impuestos.iva', amount: -0.2 }),
        ],
      }),
      mov(2, { amount: 50, balance: 1049.7, lines: [] }),
    ]);
    expect(t.byClass.expense).toBe(-0.1);
    expect(t.byClass.tax_credit).toBe(-0.2);
    expect(t.unclassified).toEqual({ count: 1, amount: 50 });
    expect(t.opening).toBe(1000);
    expect(t.closing).toBe(1049.7);
  });

  it('has no balances when empty', () => {
    expect(computeTotals([])).toMatchObject({ count: 0, opening: null, closing: null });
  });
});

describe('groupByMonth / neighbors', () => {
  const list = [
    mov(1, { date: '2026-02-27' }),
    mov(2, { date: '2026-03-02' }),
    mov(3, { date: '2026-03-05' }),
  ];

  it('groups newest first with the closing balance of each month', () => {
    const groups = groupByMonth(list);
    expect(groups.map((g) => g.month)).toEqual(['2026-03', '2026-02']);
    expect(groups[0]!.movements.map((m) => m.transactionNumber)).toEqual([3, 2]);
    expect(groups[0]!.closing).toBe(700);
    expect(groups[1]!.closing).toBe(900);
  });

  it('walks in display order', () => {
    expect(neighbors(list, 2)).toEqual({ prev: 3, next: 1 });
    expect(neighbors(list, 3)).toEqual({ prev: null, next: 2 });
    expect(neighbors(list, 9)).toEqual({ prev: null, next: null });
  });
});

describe('classificationSummary', () => {
  const cats = new Map([['sueldos', 'Sueldos']]);
  const classes = new Map([
    ['expense', 'Egreso'],
    ['tax_credit', 'Impuesto a cuenta'],
  ]);

  it('shows the category, or the line count with classes', () => {
    expect(classificationSummary([], cats, classes)).toEqual({
      label: 'Sin clasificar',
      detail: null,
    });
    expect(classificationSummary([line()], cats, classes)).toEqual({
      label: 'Sueldos',
      detail: 'Egreso',
    });
    expect(
      classificationSummary(
        [line(), line({ class: 'tax_credit' }), line({ class: 'tax_credit' })],
        cats,
        classes
      )
    ).toEqual({ label: '3 líneas', detail: 'Egreso, Impuesto a cuenta' });
  });
});
