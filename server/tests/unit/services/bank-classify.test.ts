/**
 * Silver classifier (pure). Fictitious data only.
 */

import { describe, it, expect } from 'vitest';
import {
  buildRules,
  classifyMovements,
  conceptInfo,
  movementKey,
  EMPTY_RULES,
  type ClassifiableMovement,
  type ClassifyContext,
} from '../../../services/bank-classify.service.js';
import type { IssuedInvoice, Loan, LoanInstallment } from '../../../database/schema.js';

const ACCOUNT = '0001/00000001/01';

let n = 0;
function mov(over: Partial<ClassifiableMovement>): ClassifiableMovement {
  n++;
  return {
    account: ACCOUNT,
    transactionNumber: n,
    version: 1,
    date: '2026-03-10',
    concept: 'X',
    amount: -100,
    counterpartTaxId: null,
    reason: null,
    ...over,
  };
}

const ctx = (over: Partial<ClassifyContext> = {}): ClassifyContext => ({
  rules: EMPTY_RULES,
  loans: [],
  invoices: [],
  ...over,
});

const rules = buildRules({
  accounts: { '0001/00000020/09': '20123456789' },
  counterparts: [
    { taxId: '20123456789', class: 'expense', category: 'sueldos' },
    { taxId: '27123456789', class: 'expense', category: 'proveedores.otros' },
    { taxId: '27123456789', reason: 'FACTURA', class: 'expense', category: 'honorarios' },
  ],
});

function one(m: ClassifiableMovement, c: ClassifyContext = ctx()) {
  return classifyMovements([m], c).lines.get(movementKey(m.account, m.transactionNumber));
}

const sum = (lines: Array<{ cents: number }> | undefined): number =>
  (lines ?? []).reduce((s, l) => s + l.cents, 0);

describe('concept families', () => {
  it('normalizes transfers, immediate debits, connection and AFIP', () => {
    expect(conceptInfo('TR.0000012  A 0529/0111058')).toMatchObject({
      family: 'TR A',
      destAccount: '0529/0111058',
    });
    expect(conceptInfo('TR.0000012  A 0529/01110587/43').destAccount).toBe('0529/0111058');
    expect(conceptInfo('DEBITO INMEDIATO20123456789')).toMatchObject({
      family: 'DEBITO INMEDIATO',
      taxIdDigits: '20123456789',
    });
    expect(conceptInfo('DEBITO TRANSF CONNECTION BA').family).toBe('TRANSF CONNECTION');
    expect(conceptInfo('DEBITO TRANSF CONNECTION B').family).toBe('TRANSF CONNECTION');
    expect(conceptInfo('TRANSF CONNBKG').family).toBe('TRANSF CONNECTION');
    expect(conceptInfo('PAGO AFIP 30123456789').family).toBe('PAGO AFIP');
  });
});

describe('generic and private rules', () => {
  it('classifies bank charges and taxes', () => {
    expect(one(mov({ concept: 'IMP S/DEB LEY 25413', amount: -12.5 }))?.[0]).toMatchObject({
      class: 'expense',
      category: 'impuestos.cheque',
    });
    expect(one(mov({ concept: 'I V A' }))?.[0]).toMatchObject({ class: 'tax_credit' });
    expect(one(mov({ concept: 'ING BRUTOS PERCEP' }))?.[0]?.category).toBe('impuestos.iibb');
    expect(one(mov({ concept: 'MANTENIMIENTO DE CUENTA' }))?.[0]?.category).toBe(
      'financieros.comisiones'
    );
    expect(one(mov({ concept: 'CREDITO M.E.P.', amount: 5 }))?.[0]?.category).toBe(
      'internos.inversion'
    );
  });

  it('leaves transfers without a rule pending', () => {
    const m = mov({ concept: 'TRANSF. MOBILE' });
    const r = classifyMovements([m], ctx());
    expect(r.lines.size).toBe(0);
    expect(r.pending[0]?.family).toBe('TRANSF. MOBILE');
  });

  it('resolves the tax id by destination account and applies the private rule', () => {
    const m = mov({ concept: 'TR.0000012  A 0001/0000002', amount: -500 });
    expect(one(m, ctx({ rules }))?.[0]).toMatchObject({
      category: 'sueldos',
      counterpartTaxId: '20123456789',
    });
  });

  it('matches DEBITO INMEDIATO by a truncated tax id prefix', () => {
    const m = mov({ concept: 'DEBITO INMEDIATO2012345678', amount: -500 });
    expect(one(m, ctx({ rules }))?.[0]).toMatchObject({
      category: 'sueldos',
      counterpartTaxId: '20123456789',
    });
  });

  it('prefers the rule with a matching reason', () => {
    const base = { counterpartTaxId: '27123456789', amount: -10 };
    expect(one(mov({ ...base, reason: 'FACTURA' }), ctx({ rules }))?.[0]?.category).toBe(
      'honorarios'
    );
    expect(one(mov({ ...base, reason: 'VARIOS' }), ctx({ rules }))?.[0]?.category).toBe(
      'proveedores.otros'
    );
  });
});

describe('loans', () => {
  const loan = {
    id: 1,
    account: ACCOUNT,
    operation: 'covid-2020',
    name: 'Prestamo',
    disbursedAt: '2026-01-01',
    principal: 1000,
    disbursementTransactionNumber: 900,
    estimated: false,
  } as Loan;
  const inst = (over: Partial<LoanInstallment>): LoanInstallment =>
    ({
      id: 1,
      loanId: 1,
      number: 1,
      dueDate: '2026-02-01',
      transactionNumber: 901,
      capital: 0,
      interest: 0,
      vat: 0,
      vatExtra: 0,
      stampTax: 0,
      penalty: 0,
      penaltyVat: 0,
      total: 0,
      estimated: false,
      ...over,
    }) as LoanInstallment;

  it('splits an installment and its penalty entry exactly', () => {
    const installments = [
      inst({
        id: 1,
        transactionNumber: 901,
        capital: 80,
        interest: 10,
        vat: 2.1,
        vatExtra: 0.5,
        stampTax: 0.4,
        total: 93,
      }),
      inst({ id: 2, number: 2, transactionNumber: 902, penalty: 3, penaltyVat: 0.63, total: 3.63 }),
    ];
    const c = ctx({ loans: [{ loan, installments }] });
    const a = mov({ transactionNumber: 901, concept: 'PAGO CUOTA PRESTAMO', amount: -93 });
    const b = mov({ transactionNumber: 902, concept: 'PAGO CUOTA PRESTAMO', amount: -3.63 });
    const d = mov({ transactionNumber: 900, concept: 'LIQ PRESTAMOS', amount: 1000 });
    const r = classifyMovements([a, b, d], c);
    const la = r.lines.get(movementKey(ACCOUNT, 901))!;
    expect(sum(la)).toBe(-9300);
    expect(la.find((l) => l.category === 'internos.prestamo_capital')?.cents).toBe(-8000);
    // vat_extra is IVA tax credit, stamp tax and interest are expenses
    expect(la.filter((l) => l.class === 'tax_credit').map((l) => l.cents)).toEqual([-210, -50]);
    expect(la.filter((l) => l.class === 'expense').map((l) => l.cents)).toEqual([-1000, -40]);
    const lb = r.lines.get(movementKey(ACCOUNT, 902))!;
    expect(lb.map((l) => l.cents)).toEqual([-300, -63]);
    expect(r.lines.get(movementKey(ACCOUNT, 900))?.[0]?.category).toBe('internos.prestamo_alta');
  });

  it('reports an installment that does not match the bronze amount', () => {
    const c = ctx({ loans: [{ loan, installments: [inst({ capital: 50, total: 50 })] }] });
    const r = classifyMovements([mov({ transactionNumber: 901, amount: -60 })], c);
    expect(r.errors).toHaveLength(1);
    expect(r.lines.size).toBe(0);
  });
});

describe('issued invoices (FCE)', () => {
  const invoice = (over: Partial<IssuedInvoice>): IssuedInvoice =>
    ({
      id: 1,
      issueDate: '2026-03-01',
      invoiceType: 201,
      pointOfSale: 1,
      invoiceNumber: 5,
      receiverDocNumber: '30123456789',
      total: 1000,
      ...over,
    }) as IssuedInvoice;

  it('links the invoice and books the withholdings', () => {
    const m = mov({ concept: 'TRANS PAG PROV', amount: 824, counterpartTaxId: '30123456789' });
    const lines = one(m, ctx({ invoices: [invoice({})] }))!;
    expect(lines.map((l) => [l.category, l.cents, l.issuedInvoiceId])).toEqual([
      ['cobros.servicios', 100000, 1],
      ['impuestos.retenciones', -17600, 1],
    ]);
    expect(sum(lines)).toBe(82400);
  });

  it('uses a single line when the ratio is exactly 1, and does not reuse invoices', () => {
    const c = ctx({ invoices: [invoice({})] });
    const a = mov({ concept: 'TRANS PAG PROV', amount: 1000, counterpartTaxId: '30123456789' });
    const b = mov({ concept: 'TRANS PAG PROV', amount: 1000, counterpartTaxId: '30123456789' });
    const r = classifyMovements([a, b], c);
    expect(r.lines.get(movementKey(ACCOUNT, a.transactionNumber))).toHaveLength(1);
    // the second falls back to the generic rule
    expect(r.lines.get(movementKey(ACCOUNT, b.transactionNumber))?.[0]).toMatchObject({
      category: 'cobros.servicios',
      issuedInvoiceId: null,
    });
  });

  it('prefers the ratio closest to 0.824 and ignores out-of-range ones', () => {
    const c = ctx({
      invoices: [
        invoice({ id: 1, total: 900 }), // ratio 0.91
        invoice({ id: 2, total: 1000 }), // ratio 0.82
        invoice({ id: 3, total: 2000 }), // ratio 0.41: out
        invoice({ id: 4, total: 1000, issueDate: '2025-12-01' }), // too old
      ],
    });
    const m = mov({ concept: 'TRANS PAG PROV', amount: 820, counterpartTaxId: '30123456789' });
    expect(one(m, c)?.[0]?.issuedInvoiceId).toBe(2);
  });

  it('marks a non-FCE invoice as cobros.otros', () => {
    const m = mov({ concept: 'DEPOS. ECHEQ', amount: 1000, counterpartTaxId: '30123456789' });
    expect(one(m, ctx({ invoices: [invoice({ invoiceType: 1 })] }))?.[0]?.category).toBe(
      'cobros.otros'
    );
  });
});

describe('FCI', () => {
  it('splits a redemption into position and yield', () => {
    const r = buildRules({ fciOpeningBalance: 50 });
    const a = mov({ concept: 'DEB SUSCR FCI', amount: -1000 });
    const b = mov({ concept: 'CRED RESC FCI', amount: 1100 });
    const res = classifyMovements([a, b], ctx({ rules: r }));
    const lines = res.lines.get(movementKey(ACCOUNT, b.transactionNumber))!;
    expect(lines.map((l) => [l.category, l.cents, l.origin])).toEqual([
      ['internos.fci', 105000, 'rule'],
      ['financieros.rendimiento_fci', 5000, 'fci'],
    ]);
    expect(sum(lines)).toBe(110000);
  });

  it('feeds the position from manual FCI lines and supports per-account openings', () => {
    const a = mov({ concept: 'DEB SUSCR FCI', amount: -1000 });
    const b = mov({ concept: 'CRED RESC FCI', amount: 1100 });
    const manualLines = new Map([
      [movementKey(ACCOUNT, a.transactionNumber), [{ category: 'internos.fci', cents: -100000 }]],
    ]);
    const res = classifyMovements([a, b], ctx({ manualLines }));
    expect(res.lines.has(movementKey(ACCOUNT, a.transactionNumber))).toBe(false);
    expect(res.lines.get(movementKey(ACCOUNT, b.transactionNumber))?.map((l) => l.cents)).toEqual([
      100000, 10000,
    ]);
    const r = buildRules({ fciOpeningBalance: { [ACCOUNT]: 1100 } });
    const c = mov({ concept: 'CRED RESC FCI', amount: 1100 });
    expect(one(c, ctx({ rules: r }))).toHaveLength(1);
  });
});

describe('FCE without tax id', () => {
  it('links only when there is a single candidate', () => {
    const inv = (id: number): IssuedInvoice =>
      ({
        id,
        issueDate: '2026-03-01',
        invoiceType: 201,
        pointOfSale: 1,
        invoiceNumber: id,
        receiverDocNumber: `3012345678${id}`,
        total: 1000,
      }) as IssuedInvoice;
    const m = () => mov({ concept: 'TRANS PAG PROV', amount: 824 });
    expect(one(m(), ctx({ invoices: [inv(1)] }))?.[0]?.issuedInvoiceId).toBe(1);
    expect(one(m(), ctx({ invoices: [inv(1), inv(2)] }))?.[0]?.issuedInvoiceId).toBeNull();
  });
});

describe('review fixes', () => {
  it('starts the FCI position from the opening balance in cents when the first line is manual', () => {
    const r = buildRules({ fciOpeningBalance: 1000 });
    const a = mov({ concept: 'DEB SUSCR FCI', amount: -500 });
    const b = mov({ concept: 'CRED RESC FCI', amount: 1500 });
    const manualLines = new Map([
      [movementKey(ACCOUNT, a.transactionNumber), [{ category: 'internos.fci', cents: -50000 }]],
    ]);
    const res = classifyMovements([a, b], ctx({ rules: r, manualLines }));
    expect(
      res.lines.get(movementKey(ACCOUNT, b.transactionNumber))?.map((l) => [l.category, l.cents])
    ).toEqual([['internos.fci', 150000]]);
  });

  it('never keeps a truncated tax id and reads the hint instead', () => {
    const m = mov({ concept: 'DEBITO INMEDIATO2099999999', amount: -500 });
    const r = classifyMovements([m], {
      ...ctx({ rules }),
      hints: new Map([
        [
          movementKey(m.account, m.transactionNumber),
          { description: 'pago 27-12345678-9', bankDescription: null, cat: null },
        ],
      ]),
    });
    const lines = r.lines.get(movementKey(m.account, m.transactionNumber))!;
    expect(lines[0]).toMatchObject({
      category: 'proveedores.otros',
      counterpartTaxId: '27123456789',
    });
    // without a hint nothing is stored with 10 digits
    expect(one(m, ctx({ rules }))).toBeUndefined();
  });

  it('keeps a bronze tax id of another length on the line but never a truncated concept id', () => {
    const dni = mov({ concept: 'IMP S/DEB LEY 25413', counterpartTaxId: '12345678' });
    expect(one(dni, ctx({ rules }))?.[0]?.counterpartTaxId).toBe('12345678');
    const truncated = mov({ concept: 'DEBITO INMEDIATO2099999999', amount: -500 });
    const r = classifyMovements([truncated], {
      ...ctx({ rules }),
      hints: new Map([
        [
          movementKey(truncated.account, truncated.transactionNumber),
          { description: 'algo', bankDescription: null, cat: 'inf' },
        ],
      ]),
    });
    expect(
      r.lines.get(movementKey(truncated.account, truncated.transactionNumber))?.[0]
        ?.counterpartTaxId
    ).toBeNull();
  });
});
