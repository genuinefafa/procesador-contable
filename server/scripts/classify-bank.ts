/**
 * Recomputes the silver bank layer and prints the coverage.
 *
 * Usage:
 *   bun run bank:classify -- --dry   # report only
 *   bun run bank:classify            # recompute and store
 *
 * Honors DB_PATH. Private rules: scripts/seed-data/bank-rules.json (optional).
 */

import { DB_PATH } from '../database/db.js';
import { runClassification } from '../services/bank-classify-run.service.js';

const dry = process.argv.includes('--dry');
const money = (cents: number): string =>
  (cents / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

console.info(`DB: ${DB_PATH}${dry ? ' (dry)' : ''}\n`);
const s = runClassification({ dry });
console.info(`Movements: ${s.movements}  classified: ${s.classified}  pending: ${s.pending}\n`);
for (const year of Object.keys(s.byYear).sort()) {
  console.info(year);
  for (const [cls, v] of Object.entries(s.byYear[year]!)) {
    console.info(
      `  ${cls.padEnd(11)} ${String(v.count).padStart(5)}  ${money(v.cents).padStart(18)}`
    );
  }
}
console.info('\nPending by family (top 20)');
for (const f of s.pendingByFamily) {
  console.info(`  ${String(f.count).padStart(5)}  ${money(f.cents).padStart(16)}  ${f.family}`);
}
console.info(`\nLow confidence (sheet category only): ${s.classifiedLow.total} movements`);
console.info(`  by year: ${JSON.stringify(s.classifiedLow.byYear)}`);
for (const f of s.classifiedLow.byFamily)
  console.info(`  ${String(f.count).padStart(5)}  ${f.family}`);
console.info('\nTransfers decided with sheet hints (family, via, count)');
for (const e of s.sheet)
  console.info(`  ${String(e.count).padStart(5)}  ${e.via.padEnd(7)} ${e.family}`);
console.info(`Refunds that were payroll, by year: ${JSON.stringify(s.refundOverPayrollByYear)}`);
const w = s.withholdings;
console.info(
  `\nWithholding split by tax: ${w.split} (from certificates only: ${w.fromCertificates}), exact: ${w.split - w.residuals.length}, with residue: ${w.residuals.length}`
);
for (const r of w.residuals.slice(0, 20)) {
  console.info(`  #${r.transactionNumber}: residue ${money(r.cents)}`);
}
console.info(`\nStale manual: ${s.staleManual.length}`);
for (const e of s.errors) console.info(`  ! #${e.transactionNumber}: ${e.message}`);
console.info(`Sum mismatches: ${s.mismatches.length}`);
console.info(`Persisted: ${s.persisted}`);
for (const e of s.mismatches) console.info(`  ! #${e.transactionNumber}: ${e.message}`);
process.exit(s.mismatches.length > 0 ? 1 : 0);
