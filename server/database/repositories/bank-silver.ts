/**
 * Silver bank layer: movement lines and loans.
 */

import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { getDb } from '../db.js';
import {
  bankMovementLines,
  issuedInvoices,
  loanInstallments,
  loans,
  type BankMovementLine,
  type IssuedInvoice,
  type NewBankMovementLine,
  type NewLoan,
  type NewLoanInstallment,
} from '../schema.js';
import type { LoanWithInstallments } from '../../services/bank-classify.service.js';

export class BankSilverRepository {
  listLines(): BankMovementLine[] {
    return getDb().select().from(bankMovementLines).orderBy(asc(bankMovementLines.id)).all();
  }

  listManualLines(): BankMovementLine[] {
    return getDb()
      .select()
      .from(bankMovementLines)
      .where(eq(bankMovementLines.origin, 'manual'))
      .all();
  }

  listIssuedInvoices(): IssuedInvoice[] {
    return getDb().select().from(issuedInvoices).all();
  }

  listLoans(): LoanWithInstallments[] {
    const db = getDb();
    return db
      .select()
      .from(loans)
      .all()
      .map((loan) => ({
        loan,
        installments: db
          .select()
          .from(loanInstallments)
          .where(eq(loanInstallments.loanId, loan.id))
          .orderBy(asc(loanInstallments.number), asc(loanInstallments.id))
          .all(),
      }));
  }

  /** Replaces every automatic line; manual ones stay. */
  replaceAutoLines(lines: NewBankMovementLine[]): void {
    getDb().transaction((tx) => {
      tx.delete(bankMovementLines).where(ne(bankMovementLines.origin, 'manual')).run();
      for (let i = 0; i < lines.length; i += 200) {
        const chunk = lines.slice(i, i + 200);
        if (chunk.length > 0) tx.insert(bankMovementLines).values(chunk).run();
      }
    });
  }

  /** Replaces all the lines of a movement by manual ones. */
  replaceMovementLines(
    account: string,
    transactionNumber: number,
    lines: NewBankMovementLine[]
  ): BankMovementLine[] {
    return getDb().transaction((tx) => {
      tx.delete(bankMovementLines)
        .where(
          and(
            eq(bankMovementLines.account, account),
            eq(bankMovementLines.transactionNumber, transactionNumber)
          )
        )
        .run();
      return tx.insert(bankMovementLines).values(lines).returning().all();
    });
  }

  /** Idempotent by `operation`: replaces the loan and its installments. */
  replaceLoan(loan: NewLoan, installments: Array<Omit<NewLoanInstallment, 'loanId'>>): void {
    getDb().transaction((tx) => {
      const existing = tx.select().from(loans).where(eq(loans.operation, loan.operation)).get();
      if (existing) {
        const ids = tx
          .select({ id: loanInstallments.id })
          .from(loanInstallments)
          .where(eq(loanInstallments.loanId, existing.id))
          .all()
          .map((r) => r.id);
        if (ids.length > 0) {
          tx.delete(bankMovementLines)
            .where(
              and(
                inArray(bankMovementLines.loanInstallmentId, ids),
                ne(bankMovementLines.origin, 'manual')
              )
            )
            .run();
          tx.update(bankMovementLines)
            .set({ loanInstallmentId: null })
            .where(inArray(bankMovementLines.loanInstallmentId, ids))
            .run();
        }
        tx.delete(loanInstallments).where(eq(loanInstallments.loanId, existing.id)).run();
        tx.delete(loans).where(eq(loans.id, existing.id)).run();
      }
      const created = tx.insert(loans).values(loan).returning().get();
      for (const inst of installments) {
        tx.insert(loanInstallments)
          .values({ ...inst, loanId: created.id })
          .run();
      }
    });
  }

  countLines(): number {
    return (
      getDb()
        .select({ n: sql<number>`count(*)` })
        .from(bankMovementLines)
        .get()?.n ?? 0
    );
  }
}
