/**
 * Loads withholding certificates (_RETENCION*.pdf) into the DB.
 *
 * Usage: bun run bank:withholdings -- <pdf or folder>...
 * Idempotent (agent + tax + certificate number). Honors DB_PATH.
 */

import { DB_PATH } from '../database/db.js';
import { collectPdfs, importWithholdingFiles } from '../services/withholding-import.service.js';

const paths = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (paths.length === 0) {
  console.error('Usage: bun run bank:withholdings -- <pdf or folder>...');
  process.exit(1);
}
console.info(`DB: ${DB_PATH}`);
const files = collectPdfs(paths);
const r = await importWithholdingFiles(files);
console.info(`${r.files} files: ${r.inserted} new, ${r.known} known certificates\n`);
for (const year of Object.keys(r.byYear).sort()) {
  const cols = Object.entries(r.byYear[year]!)
    .map(([tax, n]) => `${tax}=${n}`)
    .join(' ');
  console.info(`  ${year}  ${cols}`);
}
console.info(`\nFailures: ${r.failures.length}`);
for (const f of r.failures) console.info(`  ${f.file}: ${f.issues.join('; ')}`);
