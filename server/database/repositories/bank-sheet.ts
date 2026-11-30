/**
 * Hints from the manual spreadsheet, matched to bronze movements.
 */

import { getDb } from '../db.js';
import { bankSheetHints, type BankSheetHint, type NewBankSheetHint } from '../schema.js';

export class BankSheetRepository {
  constructor(private db: ReturnType<typeof getDb> = getDb()) {}

  list(): BankSheetHint[] {
    return this.db.select().from(bankSheetHints).all();
  }

  /** The sheet changes: every import replaces the whole table. */
  replaceAll(rows: NewBankSheetHint[]): void {
    this.db.transaction((tx) => {
      tx.delete(bankSheetHints).run();
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        if (chunk.length > 0) tx.insert(bankSheetHints).values(chunk).run();
      }
    });
  }
}
