/**
 * Loads the manual spreadsheet as hints for the silver classifier.
 *
 * Usage: bun run bank:sheet-hints -- <file.xlsx> [--dry]
 * Replaces the whole table on each run. Honors DB_PATH.
 */

import { DB_PATH } from '../database/db.js';
import { importSheetHints } from '../services/bank-sheet.service.js';

const dry = process.argv.includes('--dry');
const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Usage: bun run bank:sheet-hints -- <file.xlsx> [--dry]');
  process.exit(1);
}
console.info(`DB: ${DB_PATH}${dry ? ' (dry)' : ''}`);
const r = await importSheetHints(file, !dry);
console.info(`Sheet ICBC rows: ${r.rows}; bronze movements: ${r.movements}`);
console.info(
  `Matched: ${r.matched} (exact ${r.byPass.exact}, within \$1: ${r.byPass.approximate}); sheet rows without movement: ${r.unmatchedRows}`
);
console.info('By year (matched / unmatched rows):');
for (const y of [
  ...new Set([...Object.keys(r.matchedByYear), ...Object.keys(r.unmatchedByYear)]),
].sort()) {
  console.info(`  ${y}  ${r.matchedByYear[y] ?? 0} / ${r.unmatchedByYear[y] ?? 0}`);
}
