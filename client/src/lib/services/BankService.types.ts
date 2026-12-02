/**
 * Types for /api/bank (bronze movements and silver lines), as the server sends them.
 */

export type BankSource = 'icbc_api' | 'icbc_pdf_converted';
export type BankLineClass = 'income' | 'expense' | 'internal' | 'tax_credit' | 'refund';
export type BankLineOrigin = 'rule' | 'loan' | 'invoice' | 'fci' | 'manual' | 'sheet';
export type BankLineConfidence = 'high' | 'low';
export type BankMovementStatus =
  | 'classified'
  | 'classified_low'
  | 'pending'
  | 'stale_manual'
  | 'superseded';

export interface BankLine {
  id: number;
  account: string;
  transactionNumber: number;
  version: number;
  class: BankLineClass;
  category: string;
  amount: number;
  counterpartTaxId: string | null;
  description: string | null;
  issuedInvoiceId: number | null;
  loanInstallmentId: number | null;
  origin: BankLineOrigin;
  ruleKey: string | null;
  confidence: BankLineConfidence;
  createdAt: string;
}

export interface BankSheetHint {
  date: string | null;
  description: string | null;
  bankDescription: string | null;
  cat: string | null;
  amount: number | null;
}

/** Bronze row without `raw` (only the detail carries it). */
export interface BankMovementBase {
  id: number;
  importId: number;
  source: BankSource;
  account: string;
  transactionNumber: number;
  version: number;
  contentHash: string;
  date: string;
  valueDate: string | null;
  operatedAt: string | null;
  concept: string;
  conceptCode: string | null;
  ticket: string | null;
  amount: number;
  balance: number;
  channel: string | null;
  counterpartName: string | null;
  counterpartTaxId: string | null;
  counterpartCbu: string | null;
  counterpartBank: string | null;
  reasonCode: string | null;
  reason: string | null;
}

export interface BankMovement extends BankMovementBase {
  lines: BankLine[];
  status: BankMovementStatus;
  sheetHint: BankSheetHint | null;
}

export interface BankImport {
  id: number;
  source: BankSource;
  filename: string;
  sha256: string;
  account: string;
  periodFrom: string;
  periodTo: string;
  rowCount: number;
  newCount: number;
  importedAt: string;
}

export interface BankDetailLine extends BankLine {
  invoice: {
    id: number;
    issueDate: string;
    invoiceType: number;
    pointOfSale: number;
    invoiceNumber: number;
    receiverName: string | null;
    total: number | null;
  } | null;
  installment: {
    id: number;
    number: number;
    dueDate: string;
    loanName: string;
    estimated: boolean;
  } | null;
}

export interface BankMovementVersion extends BankMovementBase {
  raw: string;
  import: { id: number; filename: string; importedAt: string; source: BankSource } | null;
}

export interface BankMovementDetail extends BankMovementVersion {
  status: BankMovementStatus;
  versions: BankMovementVersion[];
  lines: BankDetailLine[];
  sheetHint: BankSheetHint | null;
}

export interface BankCatalog {
  classes: Array<{ key: BankLineClass; label: string }>;
  categories: Array<{ key: string; label: string }>;
}

export interface BankImportResponse {
  import: BankImport;
  alreadyImported: boolean;
  newRows: number;
  knownRows: number;
  changedRows: number;
  warnings: string[];
  storedAs: string;
  classification: {
    persisted: boolean;
    classified: number;
    pending: number;
    classifiedLow: number;
    staleManual: number;
    mismatches: number;
  } | null;
}
