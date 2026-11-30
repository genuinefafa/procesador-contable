/**
 * Contracts for /api/bank (bronze bank movements).
 */

import * as z from 'zod';
import { BANK_LINE_CLASSES, BANK_SOURCES } from '../database/schema.js';
import { isBankCategory } from '../services/bank-categories.js';
import { dateStringSchema } from './schemas.js';

export const BankMovementsQuerySchema = z.object({
  /** Inclusive, YYYY-MM-DD */
  from: dateStringSchema.optional(),
  /** Inclusive, YYYY-MM-DD */
  to: dateStringSchema.optional(),
  source: z.enum(BANK_SOURCES).optional(),
  importId: z.coerce.number().int().positive().optional(),
  /** `all` also returns the versions the bank replaced */
  versions: z.enum(['latest', 'all']).optional(),
  /** Silver status filter */
  status: z
    .enum(['classified', 'classified_low', 'pending', 'stale_manual', 'superseded'])
    .optional(),
});

export type BankMovementsQuery = z.infer<typeof BankMovementsQuerySchema>;

// -----------------------------------------------------------------------------
// Silver layer
// -----------------------------------------------------------------------------

export const BankLineInputSchema = z.object({
  class: z.enum(BANK_LINE_CLASSES),
  category: z.string().refine(isBankCategory, 'Categoría inexistente'),
  amount: z.number().finite(),
  counterpartTaxId: z
    .string()
    .regex(/^\d{11}$/)
    .nullable()
    .optional(),
  description: z.string().max(500).nullable().optional(),
  issuedInvoiceId: z.number().int().positive().nullable().optional(),
  loanInstallmentId: z.number().int().positive().nullable().optional(),
});

export const BankLinesPutSchema = z.object({
  lines: z.array(BankLineInputSchema).min(1),
});

const money = z.number().finite();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha debe tener formato YYYY-MM-DD');

export const LoanInstallmentInputSchema = z.object({
  number: z.number().int().positive(),
  dueDate: isoDate,
  transactionNumber: z.number().int().positive().nullable().optional(),
  capital: money.default(0),
  interest: money.default(0),
  vat: money.default(0),
  vatExtra: money.default(0),
  stampTax: money.default(0),
  penalty: money.default(0),
  penaltyVat: money.default(0),
  total: money,
  estimated: z.boolean().default(false),
});

export const LoanInputSchema = z.object({
  account: z.string().min(1),
  operation: z.string().min(1),
  name: z.string().min(1),
  disbursedAt: isoDate,
  principal: money,
  disbursementTransactionNumber: z.number().int().positive().nullable().optional(),
  estimated: z.boolean().default(false),
  installments: z.array(LoanInstallmentInputSchema).default([]),
});

export const LoansFileSchema = z.object({ loans: z.array(LoanInputSchema) });

export type LoanInput = z.infer<typeof LoanInputSchema>;
export type BankLineInput = z.infer<typeof BankLineInputSchema>;

export const BankLinesParamsSchema = z.object({
  account: z.string().min(1),
  transactionNumber: z.coerce.number().int().positive(),
});
