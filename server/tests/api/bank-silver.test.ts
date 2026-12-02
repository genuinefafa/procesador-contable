/**
 * Silver bank layer: classification run, manual lines, loans and HTTP API.
 * Fictitious data only.
 */

import { accountToPath } from '@shared/bank';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { getRawDb } from '../../database/db.js';
import { cleanupTestDb, resetTestDb, runTestMigrations } from '../../database/db-test.js';
import { app } from '../../http/app.js';
import { runClassification } from '../../services/bank-classify-run.service.js';
import { importLoans, LoanValidationError } from '../../services/bank-loans.service.js';
import { buildRules } from '../../services/bank-classify.service.js';

const ACCOUNT = '0001/00000001/01';

function insertMovement(n: number, concept: string, amount: number, version = 1): void {
  const db = getRawDb();
  db.prepare(
    `INSERT OR IGNORE INTO bank_imports (id, source, filename, sha256, account, period_from, period_to, row_count, new_count)
     VALUES (1, 'icbc_api', 'f.json', 'abc', ?, '2026-01-01', '2026-12-31', 0, 0)`
  ).run(ACCOUNT);
  db.prepare(
    `INSERT INTO bank_movements (import_id, source, account, transaction_number, version, content_hash, date, concept, amount, balance, raw)
     VALUES (1, 'icbc_api', ?, ?, ?, ?, '2026-03-10', ?, ?, 0, '{}')`
  ).run(ACCOUNT, n, version, `h${n}-${version}`, concept, amount);
}

const put = (n: number, body: unknown) =>
  app.request(`/api/bank/movements/${accountToPath(ACCOUNT)}/${n}/lines`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('bank silver', () => {
  beforeAll(async () => {
    cleanupTestDb();
    await runTestMigrations();
  });
  beforeEach(() => resetTestDb());

  it('classifies, reports pending and recomputes idempotently', () => {
    insertMovement(1, 'MANTENIMIENTO DE CUENTA', -100);
    insertMovement(2, 'TRANSF. MOBILE', -50);
    const first = runClassification();
    expect(first).toMatchObject({ movements: 2, classified: 1, pending: 1 });
    expect(first.pendingByFamily[0]?.family).toBe('TRANSF. MOBILE');
    expect(first.byYear['2026']?.expense).toEqual({ count: 1, cents: -10000 });
    runClassification();
    const rows = getRawDb().prepare('SELECT COUNT(*) AS n FROM bank_movement_lines').get() as {
      n: number;
    };
    expect(rows.n).toBe(1);
    expect(runClassification({ dry: true }).classified).toBe(1);
  });

  it('keeps manual lines and flags them when the bronze version moves on', async () => {
    insertMovement(2, 'TRANSF. MOBILE', -50);
    const bad = await put(2, {
      lines: [{ class: 'expense', category: 'sueldos', amount: -40 }],
    });
    expect(bad.status).toBe(400);
    const badCategory = await put(2, {
      lines: [{ class: 'expense', category: 'nope', amount: -50 }],
    });
    expect(badCategory.status).toBe(400);
    const ok = await put(2, {
      lines: [
        { class: 'expense', category: 'sueldos', amount: -30 },
        { class: 'expense', category: 'honorarios', amount: -20 },
      ],
    });
    expect(ok.status).toBe(200);

    runClassification();
    let list = (await (await app.request('/api/bank/movements')).json()) as {
      movements: Array<{ status: string; lines: unknown[] }>;
    };
    expect(list.movements[0]).toMatchObject({ status: 'classified' });
    expect(list.movements[0]!.lines).toHaveLength(2);

    insertMovement(2, 'TRANSF. MOBILE', -50, 2);
    const summary = runClassification();
    expect(summary.staleManual).toHaveLength(1);
    list = (await (await app.request('/api/bank/movements?status=stale_manual')).json()) as {
      movements: Array<{ status: string; lines: unknown[] }>;
    };
    expect(list.movements).toHaveLength(1);
    expect(list.movements[0]!.lines).toHaveLength(2);
    const pending = (await (await app.request('/api/bank/movements?status=pending')).json()) as {
      count: number;
    };
    expect(pending.count).toBe(0);
  });

  it('serves the catalog and runs the classification', async () => {
    insertMovement(1, 'IMP S/DEB LEY 25413', -3);
    const cats = (await (await app.request('/api/bank/categories')).json()) as {
      categories: Array<{ key: string }>;
      classes: unknown[];
    };
    expect(cats.categories.map((c) => c.key)).toContain('internos.prestamo_capital');
    expect(cats.classes).toHaveLength(5);
    const run = (await (await app.request('/api/bank/classify', { method: 'POST' })).json()) as {
      summary: { classified: number };
    };
    expect(run.summary.classified).toBe(1);
  });

  it('loads loans idempotently and validates totals', () => {
    insertMovement(5, 'PAGO CUOTA PRESTAMO', -110);
    const loan = {
      account: ACCOUNT,
      operation: 'covid-2020',
      name: 'Prestamo de prueba',
      disbursedAt: '2026-01-01',
      principal: 1000,
      installments: [
        {
          number: 1,
          dueDate: '2026-03-10',
          transactionNumber: 5,
          capital: 80,
          interest: 20,
          vat: 10,
          total: 110,
        },
      ],
    };
    expect(() =>
      importLoans({ loans: [{ ...loan, installments: [{ ...loan.installments[0], total: 111 }] }] })
    ).toThrow(LoanValidationError);
    expect(() =>
      importLoans({
        loans: [{ ...loan, installments: [{ ...loan.installments[0], capital: 70, total: 100 }] }],
      })
    ).toThrow(/débito/);
    importLoans({ loans: [loan] });
    importLoans({ loans: [loan] });
    const count = getRawDb().prepare('SELECT COUNT(*) AS n FROM loans').get() as { n: number };
    expect(count.n).toBe(1);

    const summary = runClassification({ rules: buildRules({}) });
    expect(summary.classified).toBe(1);
    expect(summary.mismatches).toHaveLength(0);
    const lines = getRawDb()
      .prepare('SELECT category, amount FROM bank_movement_lines ORDER BY id')
      .all() as Array<{ category: string; amount: number }>;
    expect(lines.reduce((s, l) => s + Math.round(l.amount * 100), 0)).toBe(-11000);
  });

  it('does not block the recompute on a stale manual and reports persisted', async () => {
    insertMovement(2, 'TRANSF. MOBILE', -50);
    insertMovement(3, 'MANTENIMIENTO DE CUENTA', -10);
    await put(2, { lines: [{ class: 'expense', category: 'sueldos', amount: -50 }] });
    insertMovement(2, 'TRANSF. MOBILE', -60, 2); // new amount: the manual line no longer adds up
    const summary = runClassification();
    expect(summary.staleManual).toHaveLength(1);
    expect(summary.mismatches).toHaveLength(0);
    expect(summary.persisted).toBe(true);
    const res = await app.request('/api/bank/classify', { method: 'POST' });
    expect(res.status).toBe(200);
  });

  it('counts loan errors once as pending', () => {
    insertMovement(5, 'PAGO CUOTA PRESTAMO', -110);
    getRawDb()
      .prepare(
        `INSERT INTO loans (id, account, operation, name, disbursed_at, principal) VALUES (1, ?, 'op', 'P', '2026-01-01', 1)`
      )
      .run(ACCOUNT);
    getRawDb()
      .prepare(
        `INSERT INTO loan_installments (loan_id, number, due_date, transaction_number, capital, total) VALUES (1, 1, '2026-03-10', 5, 50, 50)`
      )
      .run();
    const s = runClassification();
    expect(s.errors).toHaveLength(1);
    expect(s.pending).toBe(1);
  });

  it('validates PUT params, references and invoice links', async () => {
    insertMovement(2, 'TRANSF. MOBILE', -50);
    insertMovement(3, 'TRANSF. MOBILE', -50);
    getRawDb()
      .prepare(
        `INSERT INTO issued_invoices (id, issue_date, invoice_type, point_of_sale, invoice_number, total) VALUES (1, '2026-03-01', 201, 1, 1, 100)`
      )
      .run();
    const line = (extra: Record<string, unknown>) => ({
      lines: [{ class: 'income', category: 'cobros.otros', amount: -50.004, ...extra }],
    });
    expect((await put(0, line({}))).status).toBe(400);
    expect((await put(2, line({ issuedInvoiceId: 99 }))).status).toBe(400);
    expect((await put(2, line({ loanInstallmentId: 99 }))).status).toBe(400);
    expect((await put(2, line({ issuedInvoiceId: 1 }))).status).toBe(200);
    expect((await put(3, line({ issuedInvoiceId: 1 }))).status).toBe(409);
    const stored = getRawDb().prepare('SELECT amount FROM bank_movement_lines').get() as {
      amount: number;
    };
    expect(stored.amount).toBe(-50);
  });

  it('validates installments per debit across loans', () => {
    insertMovement(7, 'PAGO CUOTA PRESTAMO', -100);
    const base = {
      account: ACCOUNT,
      name: 'P',
      disbursedAt: '2026-01-01',
      principal: 1,
    };
    const inst = (capital: number) => ({
      number: 1,
      dueDate: '2026-03-10',
      transactionNumber: 7,
      capital,
      total: capital,
    });
    importLoans({
      loans: [
        { ...base, operation: 'a', installments: [inst(60)] },
        { ...base, operation: 'b', installments: [inst(40)] },
      ],
    });
    expect(() =>
      importLoans({
        loans: [
          { ...base, operation: 'a', installments: [inst(60)] },
          { ...base, operation: 'b', installments: [inst(30)] },
        ],
      })
    ).toThrow(/débito/);
  });

  it('rejects a category that does not fit the class', async () => {
    insertMovement(2, 'TRANSF. MOBILE', -50);
    const res = await put(2, { lines: [{ class: 'income', category: 'sueldos', amount: -50 }] });
    expect(res.status).toBe(400);
  });

  it('goes back to automatic with DELETE', async () => {
    insertMovement(1, 'MANTENIMIENTO DE CUENTA', -100);
    await put(1, { lines: [{ class: 'expense', category: 'proveedores.otros', amount: -100 }] });
    runClassification();
    const del = await app.request(`/api/bank/movements/${accountToPath(ACCOUNT)}/1/lines`, {
      method: 'DELETE',
    });
    expect(del.status).toBe(200);
    const row = getRawDb().prepare('SELECT category, origin FROM bank_movement_lines').get() as {
      category: string;
      origin: string;
    };
    expect(row).toEqual({ category: 'financieros.comisiones', origin: 'rule' });
    const missing = await app.request(
      `/api/bank/movements/${accountToPath(ACCOUNT)}/99/lines`,
      { method: 'DELETE' }
    );
    expect(missing.status).toBe(404);
  });

  it('versions=all: replaced versions come bare and superseded', async () => {
    insertMovement(1, 'MANTENIMIENTO DE CUENTA', -100);
    insertMovement(1, 'MANTENIMIENTO DE CUENTA', -100, 2);
    runClassification();
    const res = (await (await app.request('/api/bank/movements?versions=all')).json()) as {
      movements: Array<{ version: number; status: string; lines: unknown[] }>;
    };
    const v1 = res.movements.find((m) => m.version === 1)!;
    const v2 = res.movements.find((m) => m.version === 2)!;
    expect(v1).toMatchObject({ status: 'superseded', lines: [] });
    expect(v2.status).toBe('classified');
    expect(v2.lines).toHaveLength(1);
  });

  it('reports the manual lines that lose their installment link on a loan reload', async () => {
    insertMovement(5, 'PAGO CUOTA PRESTAMO', -100);
    const loan = {
      account: ACCOUNT,
      operation: 'op-1',
      name: 'P',
      disbursedAt: '2026-01-01',
      principal: 1,
      installments: [
        { number: 1, dueDate: '2026-03-10', transactionNumber: 5, capital: 100, total: 100 },
      ],
    };
    importLoans({ loans: [loan] });
    const inst = getRawDb().prepare('SELECT id FROM loan_installments').get() as { id: number };
    await put(5, {
      lines: [
        {
          class: 'internal',
          category: 'internos.prestamo_capital',
          amount: -100,
          loanInstallmentId: inst.id,
        },
      ],
    });
    const r = importLoans({ loans: [loan] });
    expect(r.unlinkedManual).toEqual([{ account: ACCOUNT, transactionNumber: 5 }]);
  });

  it('reports classified_low movements and returns the confidence per line', async () => {
    insertMovement(1, 'TRANSF. MOBILE', -50);
    insertMovement(2, 'MANTENIMIENTO DE CUENTA', -10);
    getRawDb()
      .prepare(
        `INSERT INTO bank_sheet_hints (account, transaction_number, sheet_date, sheet_cat, sheet_amount, source_file, sha256)
         VALUES (?, 1, '2026-03-10', 'inf', -50, 'x', 'y')`
      )
      .run(ACCOUNT);
    const summary = runClassification();
    expect(summary.classifiedLow).toMatchObject({ total: 1, byYear: { '2026': 1 } });
    const low = (await (await app.request('/api/bank/movements?status=classified_low')).json()) as {
      movements: Array<{ transactionNumber: number; lines: Array<{ confidence: string }> }>;
    };
    expect(low.movements.map((m) => m.transactionNumber)).toEqual([1]);
    expect(low.movements[0]!.lines[0]!.confidence).toBe('low');
    // a manual line is always high confidence
    await put(1, { lines: [{ class: 'expense', category: 'sueldos', amount: -50 }] });
    runClassification();
    const after = (await (
      await app.request('/api/bank/movements?status=classified_low')
    ).json()) as {
      count: number;
    };
    expect(after.count).toBe(0);
  });
});
