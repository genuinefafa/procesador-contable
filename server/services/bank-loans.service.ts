/**
 * Loads loans and installments (JSON kept outside git) into the DB.
 */

import { readFileSync } from 'fs';
import { and, desc, eq } from 'drizzle-orm';
import { LoansFileSchema, type LoanInput } from '../contracts/bank.js';
import { getDb } from '../database/db.js';
import { bankMovements } from '../database/schema.js';
import { BankSilverRepository } from '../database/repositories/bank-silver.js';
import { toCents } from '../parsers/icbc-types.js';

export class LoanValidationError extends Error {}

function bronzeAmount(account: string, transactionNumber: number): number | null {
  const row = getDb()
    .select({ amount: bankMovements.amount })
    .from(bankMovements)
    .where(
      and(
        eq(bankMovements.account, account),
        eq(bankMovements.transactionNumber, transactionNumber)
      )
    )
    .orderBy(desc(bankMovements.version))
    .limit(1)
    .get();
  return row ? row.amount : null;
}

/** total = sum of components (to the cent) and = the bronze debit when loaded. */
export function validateLoan(loan: LoanInput): void {
  const totalByTx = new Map<number, number>();
  for (const i of loan.installments) {
    const sum =
      toCents(i.capital) +
      toCents(i.interest) +
      toCents(i.vat) +
      toCents(i.vatExtra) +
      toCents(i.stampTax) +
      toCents(i.penalty) +
      toCents(i.penaltyVat);
    if (sum !== toCents(i.total)) {
      throw new LoanValidationError(
        `${loan.operation} cuota ${i.number}: el total ${i.total} no coincide con la suma de componentes ${sum / 100}`
      );
    }
    if (i.transactionNumber != null) {
      totalByTx.set(i.transactionNumber, (totalByTx.get(i.transactionNumber) ?? 0) + sum);
    }
  }
  for (const [tx, sum] of totalByTx) {
    const amount = bronzeAmount(loan.account, tx);
    if (amount !== null && -toCents(amount) !== sum) {
      throw new LoanValidationError(
        `${loan.operation}: el débito ${tx} es ${amount} y las cuotas suman ${sum / 100}`
      );
    }
  }
}

export function importLoans(
  input: unknown,
  repo = new BankSilverRepository()
): { loans: number; installments: number } {
  const parsed = LoansFileSchema.parse(input);
  for (const l of parsed.loans) validateLoan(l);
  let installments = 0;
  for (const { installments: insts, ...loan } of parsed.loans) {
    repo.replaceLoan(
      { ...loan, disbursementTransactionNumber: loan.disbursementTransactionNumber ?? null },
      insts.map((i) => ({ ...i, transactionNumber: i.transactionNumber ?? null }))
    );
    installments += insts.length;
  }
  return { loans: parsed.loans.length, installments };
}

export function importLoansFile(path: string): { loans: number; installments: number } {
  return importLoans(JSON.parse(readFileSync(path, 'utf-8')));
}
