/**
 * Silver bank layer: classification run, manual lines, loans and HTTP API.
 * Fictitious data only.
 */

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
  app.request(`/api/bank/movements/${encodeURIComponent(ACCOUNT)}/${n}/lines`, {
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
});
