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

/** total = sum of components (to the cent), per installment. */
function validateInstallments(loan: LoanInput): void {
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
  }
}

/**
 * Installments (of every loan in the file) that share a debit must add up to it:
 * validated per transaction, not per loan.
 */
export function validateLoans(loans: LoanInput[]): void {
  const byTx = new Map<string, { account: string; tx: number; cents: number; ops: Set<string> }>();
  for (const loan of loans) {
    validateInstallments(loan);
    for (const i of loan.installments) {
      if (i.transactionNumber == null) continue;
      const k = `${loan.account}|${i.transactionNumber}`;
      const e = byTx.get(k) ?? {
        account: loan.account,
        tx: i.transactionNumber,
        cents: 0,
        ops: new Set(),
      };
      e.cents += toCents(i.total);
      e.ops.add(loan.operation);
      byTx.set(k, e);
    }
  }
  for (const e of byTx.values()) {
    const amount = bronzeAmount(e.account, e.tx);
    if (amount !== null && -toCents(amount) !== e.cents) {
      throw new LoanValidationError(
        `${[...e.ops].join(', ')}: el débito ${e.tx} es ${amount} y las cuotas suman ${e.cents / 100}`
      );
    }
  }
}

export function importLoans(
  input: unknown,
  repo = new BankSilverRepository()
): {
  loans: number;
  installments: number;
  unlinkedManual: Array<{ account: string; transactionNumber: number }>;
} {
  const parsed = LoansFileSchema.parse(input);
  validateLoans(parsed.loans);
  let installments = 0;
  const unlinkedManual: Array<{ account: string; transactionNumber: number }> = [];
  for (const { installments: insts, ...loan } of parsed.loans) {
    unlinkedManual.push(
      ...repo.replaceLoan(
        { ...loan, disbursementTransactionNumber: loan.disbursementTransactionNumber ?? null },
        insts.map((i) => ({ ...i, transactionNumber: i.transactionNumber ?? null }))
      )
    );
    installments += insts.length;
  }
  return { loans: parsed.loans.length, installments, unlinkedManual };
}

export function importLoansFile(path: string): ReturnType<typeof importLoans> {
  return importLoans(JSON.parse(readFileSync(path, 'utf-8')));
}
