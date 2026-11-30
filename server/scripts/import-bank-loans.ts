/**
 * Loads loans and installments from a JSON file (kept outside git).
 *
 * Usage: bun run bank:loans -- <file.json>
 * Idempotent: replaces each loan by its `operation`. Honors DB_PATH.
 */

import { DB_PATH } from '../database/db.js';
import { importLoansFile } from '../services/bank-loans.service.js';

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Usage: bun run bank:loans -- <file.json>');
  process.exit(1);
}
try {
  console.info(`DB: ${DB_PATH}`);
  const r = importLoansFile(file);
  console.info(`${r.loans} loans, ${r.installments} installments`);
  for (const u of r.unlinkedManual) {
    console.warn(
      `  ! manual lines of ${u.account} #${u.transactionNumber} lost their installment link`
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
