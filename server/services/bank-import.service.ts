/**
 * Imports the ICBC API JSON (or a PDF converted to it) into bronze.
 */

import { createHash } from 'crypto';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { BankRepository, type BankImportResult } from '../database/repositories/bank.js';
import { parseIcbcApiJson } from '../parsers/icbc-api.js';
import { BankParseError, type ParsedBankFile } from '../parsers/icbc-types.js';

/** Parses and validates; throws BankParseError when the file is not usable. */
export function parseBankFile(bytes: Buffer): ParsedBankFile {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    throw new BankParseError(
      'Los PDF no se importan: se convierten antes a JSON con scripts/icbc-pdf-to-json.ts'
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf-8'));
  } catch {
    throw new BankParseError('Formato no soportado: se espera el JSON de movimientos de ICBC');
  }
  return parseIcbcApiJson(json);
}

const DATA_DIR = join(import.meta.dirname, '..', '..', 'data');
const RAW_SUBDIR = join('bank', 'icbc', 'movimientos');

/**
 * Base directory for the raw files: `data/` (synced off-site by kepler).
 * Tests write to a temporary directory instead.
 */
export function bankDataDir(): string {
  if (process.env.BANK_DATA_DIR) return process.env.BANK_DATA_DIR;
  if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') {
    return join(tmpdir(), 'spc-bank-test');
  }
  return DATA_DIR;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** `<from>_<to>-bajado-<YYYY-MM-DD-HHMMSS>.json`, relative to the data directory. */
export function rawFilePath(
  parsed: Pick<ParsedBankFile, 'periodFrom' | 'periodTo'>,
  now: Date
): string {
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return join(RAW_SUBDIR, `${parsed.periodFrom}_${parsed.periodTo}-bajado-${stamp}.json`);
}

export interface StoredImportResult extends BankImportResult {
  /** Where the raw bytes were saved, relative to the data directory. */
  storedAs: string;
}

export class BankImportService {
  constructor(private repo: BankRepository = new BankRepository()) {}

  importFile(bytes: Buffer, filename: string): BankImportResult {
    const parsed = parseBankFile(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return this.repo.insertFile(parsed, filename, sha256);
  }

  /**
   * Saves the raw bytes under `data/bank/icbc/movimientos/` (always: it is the
   * backup, even when the same file was already imported) and imports them with
   * that path as the filename. A file the importer rejects is removed again.
   */
  importAndStore(bytes: Buffer, now: Date = new Date()): StoredImportResult {
    const parsed = parseBankFile(bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const base = rawFilePath(parsed, now);
    mkdirSync(dirname(join(bankDataDir(), base)), { recursive: true });
    // Never overwrite: a second upload in the same second gets a suffix.
    let relative = base;
    let absolute = '';
    for (let n = 2; ; n++) {
      absolute = join(bankDataDir(), relative);
      try {
        writeFileSync(absolute, bytes, { flag: 'wx' });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        relative = base.replace(/\.json$/, `-${n}.json`);
      }
    }
    try {
      const result = this.repo.insertFile(parsed, relative, sha256);
      return { ...result, storedAs: relative };
    } catch (error) {
      rmSync(absolute, { force: true });
      throw error;
    }
  }
}
