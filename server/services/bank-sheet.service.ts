/**
 * Reads the manual movements spreadsheet (ICBC rows) and matches them to bronze.
 */

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { basename } from 'path';
import ExcelJS from 'exceljs';
import { BankRepository } from '../database/repositories/bank.js';
import { BankSheetRepository } from '../database/repositories/bank-sheet.js';
import type { NewBankSheetHint } from '../database/schema.js';
import { toCents } from '../parsers/icbc-types.js';

export interface SheetRow {
  date: string; // YYYY-MM-DD
  cents: number; // credit - debit
  description: string | null;
  bankDescription: string | null;
  cat: string | null;
}

export interface SheetMovement {
  account: string;
  transactionNumber: number;
  date: string;
  amount: number;
}

export const SHEET_MATCH_DAYS = 5;

const DAY = 86_400_000;
const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);

/**
 * Pass 1: same amount to the cent. Pass 2 (what is left): amount within less than $1,
 * same sign (rows typed without cents: whole-peso rows only). Both need a date within +-5 days.
 * Pairs go from the closest to the farthest (amount difference first in pass 2, then
 * dates): each row is used once and each movement gets one row.
 */
export function matchSheetRows(
  rows: SheetRow[],
  movements: SheetMovement[]
): {
  matches: Array<{ movement: SheetMovement; row: SheetRow; pass: 1 | 2 }>;
  unmatchedRows: SheetRow[];
} {
  const usedM = new Set<number>();
  const usedR = new Set<number>();
  const matches: Array<{ movement: SheetMovement; row: SheetRow; pass: 1 | 2 }> = [];
  for (const pass of [1, 2] as const) {
    const pairs: Array<{ diff: number; gap: number; mi: number; ri: number }> = [];
    movements.forEach((m, mi) => {
      if (usedM.has(mi)) return;
      const mc = toCents(m.amount);
      rows.forEach((r, ri) => {
        if (usedR.has(ri)) return;
        const diff = Math.abs(r.cents - mc);
        if (
          pass === 1
            ? diff !== 0
            : diff === 0 ||
              diff >= 100 ||
              r.cents % 100 !== 0 ||
              Math.sign(r.cents) !== Math.sign(mc)
        ) {
          return;
        }
        const gap = Math.abs(dayNumber(r.date) - dayNumber(m.date));
        if (gap <= SHEET_MATCH_DAYS) pairs.push({ diff, gap, mi, ri });
      });
    });
    pairs.sort((a, b) => a.diff - b.diff || a.gap - b.gap || a.mi - b.mi || a.ri - b.ri);
    for (const p of pairs) {
      if (usedM.has(p.mi) || usedR.has(p.ri)) continue;
      usedM.add(p.mi);
      usedR.add(p.ri);
      matches.push({ movement: movements[p.mi]!, row: rows[p.ri]!, pass });
    }
  }
  return { matches, unmatchedRows: rows.filter((_, i) => !usedR.has(i)) };
}

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result;
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
  }
  return v;
}

const text = (v: unknown): string | null => {
  if (v == null) return null;
  const s = (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim();
  return s === '' ? null : s;
};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export async function readSheetRows(bytes: Buffer): Promise<SheetRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.getWorksheet('Movimientos');
  if (!ws) throw new Error('El archivo no tiene la hoja "Movimientos"');
  const cols = new Map<string, number>();
  ws.getRow(1).eachCell((cell, n) => {
    const name = text(cellValue(cell.value));
    if (name) cols.set(name, n);
  });
  const need = ['Origen', 'Real / Esti', 'Debito', 'Credito'];
  for (const n of need) {
    if (!cols.has(n)) throw new Error(`Falta la columna "${n}"`);
  }
  const get = (row: ExcelJS.Row, name: string): unknown => {
    const c = cols.get(name);
    return c ? cellValue(row.getCell(c).value) : null;
  };
  const rows: SheetRow[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    if ((text(get(row, 'Origen')) ?? '').toUpperCase() !== 'ICBC') return;
    const date = get(row, 'Real / Esti');
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return;
    rows.push({
      date: date.toISOString().slice(0, 10),
      cents: toCents(num(get(row, 'Credito'))) - toCents(num(get(row, 'Debito'))),
      description: text(get(row, 'Descripcion INTERNA')),
      bankDescription: text(get(row, 'Descipción BANCO')),
      cat: text(get(row, 'Cat')),
    });
  });
  return rows;
}

export interface SheetImportReport {
  rows: number;
  movements: number;
  matched: number;
  /** Rows matched by the exact pass and by the approximate one (< $1). */
  byPass: { exact: number; approximate: number };
  matchedByYear: Record<string, number>;
  unmatchedRows: number;
  unmatchedByYear: Record<string, number>;
}

export async function importSheetHints(path: string, persist = true): Promise<SheetImportReport> {
  const bytes = readFileSync(path);
  const rows = await readSheetRows(bytes);
  const movements = new BankRepository().listMovements();
  const { matches, unmatchedRows } = matchSheetRows(rows, movements);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const sourceFile = basename(path);
  const hints: NewBankSheetHint[] = matches.map(({ movement, row }) => ({
    account: movement.account,
    transactionNumber: movement.transactionNumber,
    sheetDate: row.date,
    sheetDescription: row.description,
    sheetBankDescription: row.bankDescription,
    sheetCat: row.cat,
    sheetAmount: row.cents / 100,
    sourceFile,
    sha256,
  }));
  if (persist) new BankSheetRepository().replaceAll(hints);
  const count = (items: Array<{ date: string }>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const i of items) out[i.date.slice(0, 4)] = (out[i.date.slice(0, 4)] ?? 0) + 1;
    return out;
  };
  return {
    rows: rows.length,
    movements: movements.length,
    matched: matches.length,
    byPass: {
      exact: matches.filter((m) => m.pass === 1).length,
      approximate: matches.filter((m) => m.pass === 2).length,
    },
    matchedByYear: count(matches.map((m) => ({ date: m.row.date }))),
    unmatchedRows: unmatchedRows.length,
    unmatchedByYear: count(unmatchedRows),
  };
}
