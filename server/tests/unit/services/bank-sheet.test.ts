/**
 * Sheet hints: matching to bronze and use in the transfer classifier. Fictitious data.
 */

import { describe, it, expect } from 'vitest';
import {
  buildRules,
  classifyMovements,
  movementKey,
  taxIdFromHint,
  type ClassifiableMovement,
  type SheetHintInput,
} from '../../../services/bank-classify.service.js';
import {
  inferCounterparts,
  matchSheetRows,
  type SheetMovement,
  type SheetRow,
} from '../../../services/bank-sheet.service.js';

const ACCOUNT = '0001/00000001/01';
let n = 0;
const mov = (over: Partial<ClassifiableMovement> = {}): ClassifiableMovement => ({
  account: ACCOUNT,
  transactionNumber: ++n,
  version: 1,
  date: '2026-03-10',
  concept: 'DEBITO TRANSF CONNECTION BA',
  amount: -1000,
  counterpartTaxId: null,
  reason: null,
  ...over,
});

const rules = buildRules({
  counterparts: [
    { taxId: '20123456789', class: 'expense', category: 'sueldos' },
    { taxId: '27123456789', class: 'expense', category: 'honorarios' },
  ],
  aliases: { fa: '20123456789', 'fer ejemplo': '27123456789', fer: '27123456789' },
});

const hint = (over: Partial<SheetHintInput>): SheetHintInput => ({
  description: null,
  bankDescription: null,
  cat: null,
  ...over,
});

function run(m: ClassifiableMovement, h: SheetHintInput) {
  const r = classifyMovements([m], {
    rules,
    loans: [],
    invoices: [],
    hints: new Map([[movementKey(m.account, m.transactionNumber), h]]),
  });
  return { lines: r.lines.get(movementKey(m.account, m.transactionNumber)), r };
}

describe('tax id from a hint', () => {
  it('prefers an 11 digit tax id, then aliases as whole words, longest first', () => {
    expect(taxIdFromHint('pago a 27-12345678-9 junio', rules)).toEqual({
      taxId: '27123456789',
      via: 'cuit',
    });
    expect(taxIdFromHint('Transf a FA mes 3', rules)).toEqual({
      taxId: '20123456789',
      via: 'alias',
    });
    expect(taxIdFromHint('fafa fernando', rules)).toBeNull(); // "fa" and "fer" inside words
    expect(taxIdFromHint('fer ejemplo y fa', rules)?.taxId).toBe('27123456789');
  });
});

describe('transfers with a sheet hint', () => {
  it('gets the tax id from the alias and the category from the private rule', () => {
    const { lines } = run(mov(), hint({ description: 'Sueldo marzo FA' }));
    expect(lines?.[0]).toMatchObject({
      category: 'sueldos',
      counterpartTaxId: '20123456789',
      origin: 'sheet',
    });
  });

  it('a refund overrides the private rule', () => {
    const { lines, r } = run(mov(), hint({ description: 'Retorno de gastos FA' }));
    expect(lines?.[0]).toMatchObject({
      class: 'refund',
      category: 'devoluciones',
      counterpartTaxId: '20123456789',
      origin: 'sheet',
    });
    expect(r.refundOverPayroll).toHaveLength(1);
  });

  it('a refund also wins when the movement already has a tax id', () => {
    const m = mov({ counterpartTaxId: '20123456789' });
    expect(run(m, hint({ bankDescription: 'devolución' })).lines?.[0]?.category).toBe(
      'devoluciones'
    );
  });

  it('falls back to the sheet category without a recipient, else stays pending', () => {
    expect(run(mov(), hint({ description: 'algo', cat: 'Inf' })).lines?.[0]).toMatchObject({
      category: 'proveedores.infraestructura',
      origin: 'sheet',
    });
    expect(run(mov(), hint({ description: 'algo', cat: 'zzz' })).lines).toBeUndefined();
  });

  it('ignores hints on non-transfer movements', () => {
    const m = mov({ concept: 'MANTENIMIENTO DE CUENTA' });
    expect(run(m, hint({ cat: 'inf' })).lines?.[0]?.category).toBe('financieros.comisiones');
  });
});

describe('sheet row matching', () => {
  const row = (date: string, cents: number): SheetRow => ({
    date,
    cents,
    description: null,
    bankDescription: null,
    cat: null,
  });
  const m = (tn: number, date: string, amount: number) => ({
    account: ACCOUNT,
    transactionNumber: tn,
    date,
    amount,
  });

  it('uses each row once, one row per movement, closest date first', () => {
    const rows = [row('2026-03-10', -100000), row('2026-03-14', -100000)];
    const movs = [m(1, '2026-03-12', -1000), m(2, '2026-03-14', -1000), m(3, '2026-03-20', -1000)];
    const { matches, unmatchedRows } = matchSheetRows(rows, movs);
    expect(matches.map((x) => [x.movement.transactionNumber, x.row.date])).toEqual([
      [2, '2026-03-14'],
      [1, '2026-03-10'],
    ]);
    expect(unmatchedRows).toHaveLength(0);
  });

  it('requires the exact amount and at most 5 days', () => {
    const { matches, unmatchedRows } = matchSheetRows(
      [row('2026-03-01', -100001), row('2026-03-01', -100000)],
      [m(1, '2026-03-07', -1000)]
    );
    expect(matches).toHaveLength(0);
    expect(unmatchedRows).toHaveLength(2);
  });

  it('second pass accepts whole-peso rows only, smallest difference first', () => {
    const rows = [
      row('2026-03-10', -102266),
      row('2026-03-10', -102300),
      row('2026-03-10', -102250),
      row('2026-03-10', 102266),
    ];
    const movs = [m(1, '2026-03-10', -1022.66), m(2, '2026-03-12', -1022.7)];
    const { matches, unmatchedRows } = matchSheetRows(rows, movs);
    const byTn = Object.fromEntries(
      matches.map((x) => [x.movement.transactionNumber, [x.row.cents, x.pass]])
    );
    expect(byTn).toEqual({ 1: [-102266, 1], 2: [-102300, 2] });
    // a row with cents that is not exact, and the opposite sign, never match
    expect(unmatchedRows.map((r) => r.cents).sort()).toEqual([-102250, 102266]);
  });

  it('second pass rejects differences of $1 or more', () => {
    const { matches } = matchSheetRows([row('2026-03-10', -102300)], [m(1, '2026-03-10', -1022)]);
    expect(matches).toHaveLength(0);
  });

  const pairs = (
    matches: ReturnType<typeof matchSheetRows>['matches']
  ): Record<string, string | null> =>
    Object.fromEntries(
      matches.map((x) => [x.movement.transactionNumber, x.row.bankDescription ?? x.row.description])
    );

  it('same amount, same day: pairs by TR. number, never across different numbers', () => {
    const tr = (n: string): SheetRow => ({
      ...row('2026-03-10', -100000),
      bankDescription: `TR.${n} A 0001/00000002/01`,
    });
    // PDF concepts are cut at 27 characters
    const movs = [
      { ...m(1, '2026-03-10', -1000), concept: 'TR.300  A 0001/00000003/0' },
      { ...m(2, '2026-03-10', -1000), concept: 'TR.100  A 0001/00000001/01' },
      { ...m(3, '2026-03-10', -1000), concept: 'TR.200  A 0001/00000002/01' },
    ];
    const { matches, unmatchedRows } = matchSheetRows([tr('100'), tr('200'), tr('300')], movs);
    expect(pairs(matches)).toEqual({
      1: 'TR.300 A 0001/00000002/01',
      2: 'TR.100 A 0001/00000002/01',
      3: 'TR.200 A 0001/00000002/01',
    });
    expect(unmatchedRows).toHaveLength(0);

    // the only candidate has another TR. number: no hint rather than a wrong one
    const lone = matchSheetRows([tr('100')], [movs[2]!]);
    expect(lone.matches).toHaveLength(0);
  });

  it('same amount, same day: prefers the row whose CUIT or DNI is the counterpart', () => {
    const desc = (d: string): SheetRow => ({ ...row('2026-03-10', -100000), description: d });
    const movs = [
      { ...m(1, '2026-03-10', -1000), counterpartTaxId: '20123456789' },
      { ...m(2, '2026-03-10', -1000), counterpartTaxId: '27222222223' },
      { ...m(3, '2026-03-10', -1000), counterpartTaxId: '30333333334' },
    ];
    const rows = [
      desc('Proveedor 30-33333333-4'),
      desc('Sueldo DNI 22222222'),
      desc('Sueldo 20123456789'),
    ];
    // an 11 digit CUIT, a bare DNI and a CUIT with dashes (its DNI matches)
    const { matches } = matchSheetRows(rows, movs);
    expect(pairs(matches)).toEqual({
      1: 'Sueldo 20123456789',
      2: 'Sueldo DNI 22222222',
      3: 'Proveedor 30-33333333-4',
    });

    // two rows, two movements, sheet order reversed
    const two = matchSheetRows([rows[2]!, rows[0]!], [movs[2]!, movs[0]!]);
    expect(pairs(two.matches)).toEqual({ 1: 'Sueldo 20123456789', 3: 'Proveedor 30-33333333-4' });
  });

  it('ignores 9-10 digit numbers, which are neither a CUIT nor a DNI', () => {
    // without the filter the invoice number counts as a mismatch and the row a day off wins
    const rows = [
      { ...row('2026-03-10', -100000), description: 'FAC 0002-000000077' },
      { ...row('2026-03-11', -100000), description: 'otro pago' },
    ];
    const mv = { ...m(1, '2026-03-10', -1000), counterpartTaxId: '30111111118' };
    expect(pairs(matchSheetRows(rows, [mv]).matches)).toEqual({ 1: 'FAC 0002-000000077' });
  });

  it('the CUIT of the sheet outranks a TR. number copied into the wrong row', () => {
    const r = (n: string, d: string): SheetRow => ({
      ...row('2026-03-10', -100000),
      bankDescription: `TR.${n} A 0001/00000009/01`,
      description: d,
    });
    const movs = [
      {
        ...m(1, '2026-03-10', -1000),
        concept: 'TR.100  A 0001/00000001/0',
        counterpartTaxId: '20111111112',
      },
      {
        ...m(2, '2026-03-10', -1000),
        concept: 'TR.200  A 0001/00000002/0',
        counterpartTaxId: '27222222223',
      },
    ];
    // each row carries the other transfer's TR. number
    const { matches } = matchSheetRows(
      [r('200', 'Sueldo 20111111112'), r('100', 'Sueldo DNI 22222222')],
      movs
    );
    expect(pairs(matches)).toEqual({
      1: 'TR.200 A 0001/00000009/01',
      2: 'TR.100 A 0001/00000009/01',
    });
  });

  it('with no CUIT to compare, the TR. number breaks the tie before the date', () => {
    const r = (date: string, n: string): SheetRow => ({
      ...row(date, -100000),
      bankDescription: `TR.${n} A 0001/00000009/01`,
    });
    const mv = { ...m(1, '2026-03-10', -1000), concept: 'TR.100  A 0001/00000001/0' };
    const { matches } = matchSheetRows([r('2026-03-10', ''), r('2026-03-12', '100')], [mv]);
    expect(pairs(matches)).toEqual({ 1: 'TR.100 A 0001/00000009/01' });
  });

  it('a CUIT mismatch lowers the priority but still pairs when nothing else fits', () => {
    const r = { ...row('2026-03-12', -100000), description: 'pago 20999999999' };
    const mv = { ...m(1, '2026-03-10', -1000), counterpartTaxId: '20123456789' };
    expect(matchSheetRows([r], [mv]).matches).toHaveLength(1);
  });
});

describe('confidence', () => {
  it('is low only for lines decided by the sheet category', () => {
    const byCat = run(mov(), hint({ description: 'algo', cat: 'inf' })).lines?.[0];
    expect(byCat).toMatchObject({ ruleKey: 'sheet:cat:inf', confidence: 'low' });
    expect(run(mov(), hint({ description: 'pago FA' })).lines?.[0]?.confidence).toBe('high');
    expect(run(mov(), hint({ description: 'retiro FA' })).lines?.[0]?.confidence).toBe('high');
    const generic = classifyMovements([mov({ concept: 'MANTENIMIENTO DE CUENTA' })], {
      rules,
      loans: [],
      invoices: [],
    });
    expect([...generic.lines.values()][0]?.[0]?.confidence).toBe('high');
  });
});

describe('counterparts for old PDF movements', () => {
  const m = (
    tn: number,
    concept: string,
    counterpartTaxId: string | null = null
  ): SheetMovement => ({
    account: ACCOUNT,
    transactionNumber: tn,
    date: '2026-03-10',
    amount: -1000,
    concept,
    counterpartTaxId,
  });

  it('takes the tax id of the destination account from movements that have one', () => {
    const out = inferCounterparts([
      m(1, 'TR.100 A 0001/00000001/01', '20111111112'),
      m(2, 'TR.101 A 0001/00000002/01', '27222222223'),
      m(3, 'TR.102 A 0001/00000003/01', '30333333334'),
      m(4, 'TR.103 A 0001/00000003/01', '30444444445'),
      m(5, 'TR.50  A 0001/00000001'), // cut at 27 characters
      m(6, 'TR.51  A 0001/00000003'), // two owners: unknown
      m(7, 'TR.52  A 0001/00000009'), // never seen
    ]);
    expect(out.map((x) => x.counterpartTaxId)).toEqual([
      '20111111112',
      '27222222223',
      '30333333334',
      '30444444445',
      '20111111112',
      null,
      null,
    ]);
  });

  it('lets the sheet CUIT fix a rotation between same-amount PDF transfers', () => {
    const movs = inferCounterparts([
      m(1, 'TR.100 A 0001/00000001/01', '20111111112'),
      m(2, 'TR.101 A 0001/00000002/01', '27222222223'),
      { ...m(3, 'TR.50  A 0001/00000001'), date: '2020-09-30' },
      { ...m(4, 'TR.51  A 0001/00000002'), date: '2020-09-30' },
    ]).slice(2);
    const r = (n: string, d: string): SheetRow => ({
      date: '2020-09-30',
      cents: -100000,
      description: d,
      bankDescription: `TR.${n} A 0001/00000009/01`,
      cat: null,
    });
    const { matches } = matchSheetRows(
      [r('50', 'Retorno 27222222223'), r('51', 'Retorno 20111111112')],
      movs
    );
    expect(
      Object.fromEntries(matches.map((x) => [x.movement.transactionNumber, x.row.description]))
    ).toEqual({ 3: 'Retorno 20111111112', 4: 'Retorno 27222222223' });
  });
});
