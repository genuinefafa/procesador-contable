/**
 * Reads withholding certificate PDFs and stores them (idempotent).
 */

import { createHash } from 'crypto';
import { readdirSync, readFileSync, statSync } from 'fs';
import { basename, join } from 'path';
import pdf from 'pdf-parse';
import { WithholdingRepository } from '../database/repositories/withholding.js';
import { parseWithholdingText } from '../parsers/withholding-pdf.js';

export interface WithholdingImportReport {
  files: number;
  inserted: number;
  known: number;
  /** Certificates parsed, by year of payment and tax. */
  byYear: Record<string, Record<string, number>>;
  /** Files with nothing parsed or with unparseable blocks. */
  failures: Array<{ file: string; issues: string[] }>;
}

export function collectPdfs(paths: string[]): string[] {
  const out: string[] = [];
  const walk = (p: string): void => {
    if (statSync(p).isDirectory()) {
      for (const name of readdirSync(p).sort()) walk(join(p, name));
    } else if (/^_RETENCION.*\.pdf$/i.test(basename(p)) || paths.includes(p)) {
      out.push(p);
    }
  };
  paths.forEach(walk);
  return out;
}

export async function importWithholdingFiles(
  files: string[],
  repo = new WithholdingRepository()
): Promise<WithholdingImportReport> {
  const report: WithholdingImportReport = {
    files: files.length,
    inserted: 0,
    known: 0,
    byYear: {},
    failures: [],
  };
  for (const file of files) {
    const bytes = readFileSync(file);
    const parsed = parseWithholdingText((await pdf(bytes)).text);
    if (parsed.issues.length > 0) report.failures.push({ file, issues: parsed.issues });
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const r = repo.insertMany(
      parsed.certificates.map((c) => ({ ...c, sourceFile: basename(file), sha256 }))
    );
    report.inserted += r.inserted;
    report.known += r.known;
    for (const c of parsed.certificates) {
      const year = c.paymentDate.slice(0, 4);
      const row = (report.byYear[year] ??= {});
      row[c.tax] = (row[c.tax] ?? 0) + 1;
    }
  }
  return report;
}
