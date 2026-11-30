/**
 * Withholding certificates (constancias de retención).
 */

import { asc } from 'drizzle-orm';
import { getDb } from '../db.js';
import {
  withholdingCertificates,
  type NewWithholdingCertificate,
  type WithholdingCertificate,
} from '../schema.js';

export class WithholdingRepository {
  constructor(private db: ReturnType<typeof getDb> = getDb()) {}

  list(): WithholdingCertificate[] {
    return this.db
      .select()
      .from(withholdingCertificates)
      .orderBy(asc(withholdingCertificates.paymentDate), asc(withholdingCertificates.id))
      .all();
  }

  /** Idempotent: certificates already stored (agent + tax + number) are skipped. */
  insertMany(rows: NewWithholdingCertificate[]): { inserted: number; known: number } {
    let inserted = 0;
    this.db.transaction((tx) => {
      for (const row of rows) {
        const r = tx
          .insert(withholdingCertificates)
          .values(row)
          .onConflictDoNothing()
          .returning({ id: withholdingCertificates.id })
          .all();
        if (r.length > 0) inserted++;
      }
    });
    return { inserted, known: rows.length - inserted };
  }
}
