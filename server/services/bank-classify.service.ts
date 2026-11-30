/**
 * Silver layer classifier: splits each bronze movement into lines that add up
 * exactly to its amount. Pure: everything it needs comes in `ClassifyContext`.
 *
 * Order per movement: (1) loan, (2) issued invoice (FCE), (3) private rules by
 * counterpart tax id, (4) generic rules by concept family, (5) pending.
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { toCents } from '../parsers/icbc-types.js';
import type {
  BankLineClass,
  BankLineOrigin,
  BankLineConfidence,
  Loan,
  LoanInstallment,
  IssuedInvoice,
  WithholdingCertificate,
} from '../database/schema.js';
import { isBankCategory, type BankCategory } from './bank-categories.js';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export interface ClassifiableMovement {
  account: string;
  transactionNumber: number;
  version: number;
  date: string;
  concept: string;
  amount: number;
  counterpartTaxId: string | null;
  reason: string | null;
}

export interface ClassifiedLine {
  class: BankLineClass;
  category: BankCategory;
  /** Cents, signed like the movement. */
  cents: number;
  counterpartTaxId: string | null;
  description: string | null;
  issuedInvoiceId: number | null;
  loanInstallmentId: number | null;
  origin: BankLineOrigin;
  ruleKey: string | null;
  confidence: BankLineConfidence;
}

export interface PrivateRule {
  taxId: string;
  reason?: string;
  name?: string;
  class: BankLineClass;
  category: BankCategory;
}

export interface BankRules {
  /** Destination account (SSSS/NNNNNNN) -> counterpart tax id. */
  accounts: Record<string, string>;
  counterparts: PrivateRule[];
  /** Lowercase alias (whole words) -> tax id, to read recipients in the sheet hints. */
  aliases: Record<string, string>;
  /** Per account, or one number that applies only when there is a single account. */
  fciOpeningBalance: number | Record<string, number>;
}

export interface LoanWithInstallments {
  loan: Loan;
  installments: LoanInstallment[];
}

export interface ClassifyContext {
  rules: BankRules;
  loans: LoanWithInstallments[];
  invoices: IssuedInvoice[];
  /** Invoices already linked to lines the classifier will not regenerate (manual). */
  usedInvoiceIds?: Set<number>;
  /** Withholding certificates (constancias): split the withholding by tax. */
  withholdings?: WithholdingCertificate[];
  /** Spreadsheet hints by movementKey (matched on amount and date). */
  hints?: Map<string, SheetHintInput>;
  /**
   * Movements that carry manual lines: not classified, but their `internos.fci` lines
   * still move the FCI position. Keyed by movementKey.
   */
  manualLines?: Map<string, Array<{ category: string; cents: number }>>;
}

export interface SheetHintInput {
  description: string | null;
  bankDescription: string | null;
  cat: string | null;
}

/** How a sheet hint decided a transfer. */
export type SheetVia = 'refund' | 'cuit' | 'alias' | 'cat';

export interface ClassifyResult {
  /** Key `${account}|${transactionNumber}`. Movements without rule are absent. */
  lines: Map<string, ClassifiedLine[]>;
  /** Pending movements with their family, for the coverage report. */
  pending: Array<{ movement: ClassifiableMovement; family: string }>;
  /** Movements that could not be classified consistently (e.g. loan total mismatch). */
  errors: Array<{ movement: ClassifiableMovement; message: string }>;
  withholdings: WithholdingStats;
  /** Transfers decided with a sheet hint. */
  sheet: Array<{ movement: ClassifiableMovement; family: string; via: SheetVia }>;
  /** Refunds (devoluciones) that a private rule would have booked as payroll. */
  refundOverPayroll: ClassifiableMovement[];
}

export interface WithholdingStats {
  /** Collections whose withholding was split by tax using certificates. */
  split: number;
  /** Of those, collections rebuilt from certificates alone (no issued invoice). */
  fromCertificates: number;
  /** Certificates did not match total - net: the residue went to `impuestos.retenciones`. */
  residuals: Array<{ account: string; transactionNumber: number; cents: number }>;
}

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

export const movementKey = (account: string, transactionNumber: number): string =>
  `${account}|${transactionNumber}`;

// -----------------------------------------------------------------------------
// Private rules
// -----------------------------------------------------------------------------

export const EMPTY_RULES: BankRules = {
  accounts: {},
  counterparts: [],
  aliases: {},
  fciOpeningBalance: 0,
};

/** `0529/01110587/43` or `0529/0111058` -> `0529/0111058`. */
export function normalizeDestAccount(raw: string): string | null {
  const m = /(\d{4})\/(\d{7,8})/.exec(raw);
  return m ? `${m[1]}/${m[2]!.slice(0, 7)}` : null;
}

export function buildRules(input: unknown): BankRules {
  const obj = (input ?? {}) as {
    accounts?: Record<string, string>;
    counterparts?: Array<Record<string, unknown>>;
    fciOpeningBalance?: number | Record<string, number>;
    aliases?: Record<string, string>;
  };
  const accounts: Record<string, string> = {};
  for (const [account, taxId] of Object.entries(obj.accounts ?? {})) {
    const key = normalizeDestAccount(account);
    if (!key) throw new Error(`Cuenta destino inválida en las reglas: ${account}`);
    accounts[key] = String(taxId).replace(/\D/g, '');
  }
  const counterparts = (obj.counterparts ?? []).map((c): PrivateRule => {
    const category = String(c.category);
    if (!isBankCategory(category)) throw new Error(`Categoría inválida en las reglas: ${category}`);
    const cls = String(c.class) as BankLineClass;
    if (!['income', 'expense', 'internal', 'tax_credit', 'refund'].includes(cls)) {
      throw new Error(`Clase inválida en las reglas: ${cls}`);
    }
    return {
      taxId: String(c.taxId).replace(/\D/g, ''),
      reason: typeof c.reason === 'string' && c.reason ? c.reason : undefined,
      name: typeof c.name === 'string' && c.name ? c.name : undefined,
      class: cls,
      category,
    };
  });
  const aliases: Record<string, string> = {};
  for (const [alias, taxId] of Object.entries(obj.aliases ?? {})) {
    aliases[alias.trim().toLowerCase()] = String(taxId).replace(/\D/g, '');
  }
  return { accounts, counterparts, aliases, fciOpeningBalance: obj.fciOpeningBalance ?? 0 };
}

export const DEFAULT_RULES_PATH = join(
  import.meta.dirname,
  '..',
  'scripts',
  'seed-data',
  'bank-rules.json'
);

/** Without the file there are no private rules. */
export function loadBankRules(path: string = DEFAULT_RULES_PATH): BankRules {
  if (!existsSync(path)) return EMPTY_RULES;
  return buildRules(JSON.parse(readFileSync(path, 'utf-8')));
}

// -----------------------------------------------------------------------------
// Concept families
// -----------------------------------------------------------------------------

export interface ConceptInfo {
  family: string;
  /** Destination account normalized to SSSS/NNNNNNN (TR A). */
  destAccount?: string;
  /** Digits found in the concept; PDFs truncate them (10 digits instead of 11). */
  taxIdDigits?: string;
}

export function conceptInfo(concept: string): ConceptInfo {
  const c = concept.toUpperCase().replace(/\s+/g, ' ').trim();
  let m = /^TR\.?\d* A (\d{4}\/\d{7,8})/.exec(c);
  if (m) return { family: 'TR A', destAccount: normalizeDestAccount(m[1]!) ?? undefined };
  m = /^DEBITO INMEDIATO ?(\d{8,11})/.exec(c);
  if (m) return { family: 'DEBITO INMEDIATO', taxIdDigits: m[1] };
  if (/^DEBITO INMEDIATO/.test(c)) return { family: 'DEBITO INMEDIATO' };
  if (/^(DEBITO TRANSF CONNECTION B|TRANSF CONNBKG)/.test(c)) {
    return { family: 'TRANSF CONNECTION' };
  }
  m = /^PAGO AFIP ?(\d*)/.exec(c);
  if (m) return { family: 'PAGO AFIP', taxIdDigits: m[1] || undefined };
  return { family: c.replace(/\d{5,}/g, '#') };
}

// -----------------------------------------------------------------------------
// Generic rules
// -----------------------------------------------------------------------------

interface GenericRule {
  key: string;
  test: RegExp;
  class: BankLineClass;
  category: BankCategory;
}

const g = (key: string, test: RegExp, cls: BankLineClass, category: BankCategory): GenericRule => ({
  key,
  test,
  class: cls,
  category,
});

const GENERIC_RULES: GenericRule[] = [
  g('cheque_tax', /^(IMP S\/DEB|IMP S\/CRED|AJUSTE IMP CRED)/, 'expense', 'impuestos.cheque'),
  g(
    'iva',
    /^(IMPUESTO AL VALOR AGREGADO|I V A|IVA ALICUOTA REDUCIDA|IVA REDUCIDA|PERCEPCION IVA RG 2408|IVA RG 2408)/,
    'tax_credit',
    'impuestos.iva'
  ),
  g(
    'iibb',
    /^(ING BRUTOS PERCEP|R\/RECAUDACION IB SIRCREB|AJUSTE RECAUD IB SIRCREB)/,
    'tax_credit',
    'impuestos.iibb'
  ),
  g('afip', /^(DEB TRANS AFIP|PAGO AFIP)/, 'expense', 'impuestos.otros'),
  g(
    'fees',
    /^(MANTENIMIENTO DE CUENTA|COM MANT CT|PAQUETE GESTION CLICK|COM SUELDO SISTEMA ABIERTO|COM B@C TRF|COM MPAY TRF|COMISION CHEQUE|COMIS\. RECH|COM\. RECHAZO|SELLADO)/,
    'expense',
    'financieros.comisiones'
  ),
  g('interest', /^(DEBITO LIQUIDACION INTERES|DEB LIQ INTER)/, 'expense', 'financieros.intereses'),
  g('payroll', /^(PLAN ACREDITAMIENTO DE SUEL|ACREDITACION SUELDO SIST AB)/, 'expense', 'sueldos'),
  g('inversion', /^CREDITO M\.E\.P\./, 'internal', 'internos.inversion'),
  g('loan_disbursement', /^(LIQ PRESTAMOS|CRED PMO EMPR)/, 'internal', 'internos.prestamo_alta'),
  g('cheque_return', /^RECHAZO CHEQUE/, 'income', 'cobros.otros'),
];

const FCI_RE = /^(DEB SUSCR FCI|CRED RESC FCI|CREDITO POR RESCATE FCI|DEBITO POR RESCATE FCI)/;
const FCE_CONCEPT_RE = /^(TRANS PAG PROV|DEPOS\. ECHEQ|DEPOSITO CHEQUES|DEP\.CHQ)/;
const FCE_FALLBACK = g('fce_fallback', /./, 'income', 'cobros.servicios');
const DEPOSIT_FALLBACK = g('deposit', /./, 'income', 'cobros.otros');

// -----------------------------------------------------------------------------
// Sheet hints
// -----------------------------------------------------------------------------

const TRANSFER_FAMILY_RE =
  /^(TR A|TRANSF CONNECTION|DEBITO INMEDIATO|TRANSF\. E\/BCOS|TRANSFERENCIA PUSH|TRANSF\.ACC\.GR\.|TRANSF\. MOBILE|CREDITO INMEDIATO|GYT - TRANSF|PAG ELECTR B2B|PAGO SANCOR)/;

export const isTransferFamily = (family: string): boolean => TRANSFER_FAMILY_RE.test(family);

const REFUND_RE = /\b(retorno|reintegro|retiro|devoluci[oó]n)\b/i;

const SHEET_CATS: Record<string, [BankLineClass, BankCategory]> = {
  ret: ['refund', 'devoluciones'],
  hon: ['expense', 'sueldos'],
  '3ros': ['expense', 'proveedores.otros'],
  pag: ['expense', 'proveedores.otros'],
  inf: ['expense', 'proveedores.infraestructura'],
  act: ['expense', 'proveedores.actividades'],
  com: ['expense', 'proveedores.comercial'],
  ban: ['expense', 'financieros.comisiones'],
  serv: ['income', 'cobros.servicios'],
  prec: ['income', 'cobros.precio_fijo'],
  subs: ['income', 'cobros.subsidios'],
  inv: ['internal', 'internos.inversion'],
};

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** An 11 digit tax id in the text, else an alias as whole words (longest wins). */
export function taxIdFromHint(
  text: string,
  rules: BankRules
): { taxId: string; via: 'cuit' | 'alias' } | null {
  const m = /(?<!\d)(\d{11})(?!\d)|(?<!\d)(\d{2})-(\d{8})-(\d)(?!\d)/.exec(text);
  if (m) return { taxId: m[1] ?? `${m[2]}${m[3]}${m[4]}`, via: 'cuit' };
  const lower = text.toLowerCase();
  const aliases = Object.keys(rules.aliases).sort((a, b) => b.length - a.length);
  for (const alias of aliases) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(alias)}(?![\\p{L}\\p{N}])`, 'u');
    if (re.test(lower)) return { taxId: rules.aliases[alias]!, via: 'alias' };
  }
  return null;
}

// -----------------------------------------------------------------------------
// Counterpart tax id
// -----------------------------------------------------------------------------

/** Only complete tax ids (11 digits) are used; anything else is null so the sheet hint is read. */
function resolveTaxId(m: ClassifiableMovement, info: ConceptInfo, rules: BankRules): string | null {
  const complete = (t: string | null | undefined): string | null => {
    const digits = (t ?? '').replace(/\D/g, '');
    return digits.length === 11 ? digits : null;
  };
  if (m.counterpartTaxId) return complete(m.counterpartTaxId);
  if (info.taxIdDigits) {
    if (info.taxIdDigits.length >= 11) return complete(info.taxIdDigits);
    const known = new Set([
      ...Object.values(rules.accounts),
      ...rules.counterparts.map((c) => c.taxId),
    ]);
    const hits = [...known].filter((t) => t.startsWith(info.taxIdDigits!));
    return hits.length === 1 ? complete(hits[0]) : null;
  }
  if (info.destAccount) return complete(rules.accounts[info.destAccount]);
  return null;
}

function findPrivateRule(
  taxId: string,
  reason: string | null,
  rules: BankRules
): PrivateRule | undefined {
  const candidates = rules.counterparts.filter(
    (r) =>
      r.taxId === taxId &&
      (!r.reason || (reason !== null && r.reason.toUpperCase() === reason.toUpperCase()))
  );
  return candidates.find((r) => r.reason) ?? candidates[0];
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/** The only place that decides confidence: lines resolved by the sheet category alone are low. */
export const lineConfidence = (ruleKey: string | null): BankLineConfidence =>
  ruleKey?.startsWith('sheet:cat:') ? 'low' : 'high';

function line(
  cents: number,
  cls: BankLineClass,
  category: BankCategory,
  origin: BankLineOrigin,
  extra: Partial<ClassifiedLine> = {}
): ClassifiedLine {
  const out = {
    class: cls,
    category,
    cents,
    counterpartTaxId: null,
    description: null,
    issuedInvoiceId: null,
    loanInstallmentId: null,
    origin,
    ruleKey: null,
    ...extra,
  };
  return { ...out, confidence: lineConfidence(out.ruleKey) };
}

const DAY = 86_400_000;
const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);

function monthEnd(iso: string): number {
  const [y, mo] = iso.split('-').map(Number) as [number, number];
  return Math.floor(Date.UTC(y, mo, 0) / DAY); // day 0 of next month
}

const FCE_TARGET_RATIO = 0.824;

// -----------------------------------------------------------------------------
// Classifier
// -----------------------------------------------------------------------------

export function classifyMovements(
  movements: ClassifiableMovement[],
  ctx: ClassifyContext
): ClassifyResult {
  const result: ClassifyResult = {
    lines: new Map(),
    pending: [],
    errors: [],
    withholdings: { split: 0, fromCertificates: 0, residuals: [] },
    sheet: [],
    refundOverPayroll: [],
  };
  const used = new Set(ctx.usedInvoiceIds ?? []);
  // transaction_number is consecutive and chronological in both sources (the PDF seed was
  // numbered backwards preserving order), so ordering by it also orders the FCI position.
  const accountCount = new Set(movements.map((m) => m.account)).size;
  const opening = (account: string): number => {
    const o = ctx.rules.fciOpeningBalance;
    if (typeof o === 'number') return accountCount === 1 ? o : 0;
    return o[account] ?? 0;
  };
  const ordered = [...movements].sort(
    (a, b) => a.account.localeCompare(b.account) || a.transactionNumber - b.transactionNumber
  );

  const installmentsByTx = new Map<string, Array<{ loan: Loan; inst: LoanInstallment }>>();
  const disbursements = new Map<string, Loan>();
  for (const { loan, installments } of ctx.loans) {
    if (loan.disbursementTransactionNumber != null) {
      disbursements.set(movementKey(loan.account, loan.disbursementTransactionNumber), loan);
    }
    for (const inst of installments) {
      if (inst.transactionNumber == null) continue;
      const k = movementKey(loan.account, inst.transactionNumber);
      installmentsByTx.set(k, [...(installmentsByTx.get(k) ?? []), { loan, inst }]);
    }
  }

  const certs = { all: ctx.withholdings ?? [], used: new Set<number>() };

  // FCI position per account, in cents.
  const fciPosition = new Map<string, number>();

  for (const m of ordered) {
    const key = movementKey(m.account, m.transactionNumber);
    const cents = toCents(m.amount);
    const manual = ctx.manualLines?.get(key);
    if (manual) {
      for (const l of manual) {
        if (l.category === 'internos.fci') {
          fciPosition.set(
            m.account,
            (fciPosition.get(m.account) ?? toCents(opening(m.account))) - l.cents
          );
        }
      }
      continue;
    }
    const concept = m.concept.toUpperCase().replace(/\s+/g, ' ').trim();
    const info = conceptInfo(m.concept);
    let taxId = resolveTaxId(m, info, ctx.rules);
    let lines: ClassifiedLine[] | null = null;

    // (1) loans
    const disbursed = disbursements.get(key);
    if (disbursed) {
      lines = [
        line(cents, 'internal', 'internos.prestamo_alta', 'loan', {
          description: `Desembolso ${disbursed.name}`,
          ruleKey: `loan:${disbursed.operation}:disbursement`,
        }),
      ];
    }
    const paid = installmentsByTx.get(key);
    if (!lines && paid) {
      lines = loanInstallmentLines(paid);
      const sum = lines.reduce((s, l) => s + l.cents, 0);
      if (sum !== cents) {
        result.errors.push({
          movement: m,
          message: `La cuota suma ${sum / 100} y el movimiento ${cents / 100}`,
        });
        continue;
      }
    }

    // (2) issued invoice
    if (!lines && cents > 0 && FCE_CONCEPT_RE.test(concept)) {
      lines =
        invoiceLines(m, cents, taxId, ctx.invoices, used, certs, result.withholdings) ??
        certificateLines(m, cents, taxId, certs, result.withholdings, ctx.invoices, used);
    }

    // (3) transfers with a sheet hint: the recipient written there is reliable
    const hint = isTransferFamily(info.family) ? ctx.hints?.get(key) : undefined;
    let viaCuit: SheetVia | null = null;
    if (!lines && hint) {
      const hintText = [hint.description, hint.bankDescription].filter(Boolean).join(' ');
      const hinted = taxId ? null : taxIdFromHint(hintText, ctx.rules);
      if (hinted) {
        taxId = hinted.taxId;
        viaCuit = hinted.via;
      }
      if (REFUND_RE.test(hintText)) {
        const payroll = taxId ? findPrivateRule(taxId, m.reason, ctx.rules) : undefined;
        if (payroll?.category === 'sueldos') result.refundOverPayroll.push(m);
        lines = [
          line(cents, 'refund', 'devoluciones', 'sheet', {
            counterpartTaxId: taxId,
            description: hint.description ?? hint.bankDescription,
            ruleKey: 'sheet:refund',
          }),
        ];
        result.sheet.push({ movement: m, family: info.family, via: 'refund' });
      }
    }

    // (3b) private rules
    if (!lines && taxId) {
      const rule = findPrivateRule(taxId, m.reason, ctx.rules);
      if (rule) {
        lines = [
          line(cents, rule.class, rule.category, viaCuit ? 'sheet' : 'rule', {
            counterpartTaxId: taxId,
            description: rule.name ?? (viaCuit ? (hint?.description ?? null) : null),
            ruleKey: `private:${rule.taxId}${rule.reason ? `:${rule.reason}` : ''}`,
          }),
        ];
        if (viaCuit && hint) result.sheet.push({ movement: m, family: info.family, via: viaCuit });
      }
    }

    // (3c) last resort for transfers: the sheet category
    if (!lines && hint) {
      const mapped = hint.cat ? SHEET_CATS[hint.cat.trim().toLowerCase()] : undefined;
      if (mapped) {
        lines = [
          line(cents, mapped[0], mapped[1], 'sheet', {
            counterpartTaxId: taxId,
            description: hint.description ?? hint.bankDescription,
            ruleKey: `sheet:cat:${hint.cat!.trim().toLowerCase()}`,
          }),
        ];
        result.sheet.push({ movement: m, family: info.family, via: 'cat' });
      }
    }

    // (4) generic rules
    if (!lines && FCI_RE.test(concept)) {
      lines = fciLines(m, cents, fciPosition, opening(m.account));
    }
    if (!lines) {
      const rule = GENERIC_RULES.find((r) => r.test.test(concept));
      if (rule) {
        lines = [
          line(cents, rule.class, rule.category, 'rule', {
            counterpartTaxId: taxId,
            ruleKey: `generic:${rule.key}`,
          }),
        ];
      } else if (FCE_CONCEPT_RE.test(concept)) {
        const fb = concept.startsWith('TRANS PAG PROV') ? FCE_FALLBACK : DEPOSIT_FALLBACK;
        lines = [
          line(cents, fb.class, fb.category, 'rule', {
            counterpartTaxId: taxId,
            ruleKey: `generic:${fb.key}`,
          }),
        ];
      }
    }

    // A bronze id of another length (e.g. a DNI) is not searched in rules, but it is kept.
    const bronzeRaw = m.counterpartTaxId?.replace(/\D/g, '') || null;
    if (lines && bronzeRaw && !taxId) {
      lines = lines.map((l) => (l.counterpartTaxId ? l : { ...l, counterpartTaxId: bronzeRaw }));
    }

    // (5) pending
    if (lines) result.lines.set(key, lines);
    else result.pending.push({ movement: m, family: info.family });
  }
  return result;
}

function loanInstallmentLines(
  paid: Array<{ loan: Loan; inst: LoanInstallment }>
): ClassifiedLine[] {
  const out: ClassifiedLine[] = [];
  for (const { loan, inst } of paid) {
    const base = {
      loanInstallmentId: inst.id,
      ruleKey: `loan:${loan.operation}:${inst.number}`,
    };
    const label = `${loan.name} cuota ${inst.number}`;
    const add = (value: number, cls: BankLineClass, category: BankCategory, what: string): void => {
      const c = toCents(value);
      if (c !== 0) {
        out.push(line(-c, cls, category, 'loan', { ...base, description: `${label}: ${what}` }));
      }
    };
    add(inst.capital, 'internal', 'internos.prestamo_capital', 'capital');
    add(inst.interest, 'expense', 'financieros.intereses', 'intereses');
    add(inst.stampTax, 'expense', 'financieros.intereses', 'sellado');
    add(inst.penalty, 'expense', 'financieros.intereses', 'punitorios');
    add(inst.vat, 'tax_credit', 'impuestos.iva', 'IVA');
    add(inst.vatExtra, 'tax_credit', 'impuestos.iva', 'IVA adicional');
    add(inst.penaltyVat, 'tax_credit', 'impuestos.iva', 'IVA punitorios');
  }
  return out;
}

function invoiceLines(
  m: ClassifiableMovement,
  cents: number,
  taxId: string | null,
  invoices: IssuedInvoice[],
  used: Set<number>,
  certs: CertState,
  stats: WithholdingStats
): ClassifiedLine[] | null {
  const day = dayNumber(m.date);
  const end = monthEnd(m.date);
  let best: { inv: IssuedInvoice; ratioGap: number; dayGap: number } | null = null;
  let candidates = 0;
  for (const inv of invoices) {
    if (used.has(inv.id) || !inv.total) continue;
    if (taxId && inv.receiverDocNumber !== taxId) continue;
    const d = dayNumber(inv.issueDate);
    if (d < day - 45 || d > end) continue;
    const total = toCents(inv.total);
    if (total <= 0) continue;
    const ratio = cents / total;
    if (ratio < 0.75 || ratio > 1) continue;
    candidates++;
    const cand = { inv, ratioGap: Math.abs(ratio - FCE_TARGET_RATIO), dayGap: Math.abs(d - day) };
    if (
      !best ||
      cand.ratioGap < best.ratioGap - 1e-9 ||
      (Math.abs(cand.ratioGap - best.ratioGap) <= 1e-9 && cand.dayGap < best.dayGap)
    ) {
      best = cand;
    }
  }
  // Without a tax id the match is a guess: link only when there is a single candidate.
  if (!best || (!taxId && candidates > 1)) return null;
  const inv = best.inv;
  used.add(inv.id);
  const total = toCents(inv.total!);
  const number = `${String(inv.pointOfSale).padStart(5, '0')}-${String(inv.invoiceNumber).padStart(8, '0')}`;
  const out = [
    line(
      total,
      'income',
      inv.invoiceType === 201 ? 'cobros.servicios' : 'cobros.otros',
      'invoice',
      {
        counterpartTaxId: inv.receiverDocNumber ?? taxId,
        description: `Factura ${number}`,
        issuedInvoiceId: inv.id,
        ruleKey: 'fce',
      }
    ),
  ];
  if (total !== cents) {
    const invCerts = certs.all.filter(
      (c) =>
        c.agentTaxId === inv.receiverDocNumber &&
        c.invoicePointOfSale === inv.pointOfSale &&
        c.invoiceNumber === inv.invoiceNumber &&
        !certs.used.has(c.id)
    );
    const taxLines = withholdingLines(invCerts, certs, cents - total, {
      counterpartTaxId: inv.receiverDocNumber ?? taxId,
      issuedInvoiceId: inv.id,
      what: `factura ${number}`,
    });
    if (taxLines) {
      out.push(...taxLines.lines);
      stats.split++;
      if (taxLines.residual !== 0) {
        stats.residuals.push({
          account: m.account,
          transactionNumber: m.transactionNumber,
          cents: taxLines.residual,
        });
      }
    } else {
      out.push(
        line(cents - total, 'tax_credit', 'impuestos.retenciones', 'invoice', {
          counterpartTaxId: inv.receiverDocNumber ?? taxId,
          description: `Retenciones factura ${number}`,
          issuedInvoiceId: inv.id,
          ruleKey: 'fce',
        })
      );
    }
  }
  return out;
}

interface CertState {
  all: WithholdingCertificate[];
  used: Set<number>;
}

const TAX_CATEGORY = {
  iva: 'impuestos.iva',
  iibb: 'impuestos.iibb',
  ganancias: 'impuestos.ganancias',
  suss: 'impuestos.suss',
} as const;

/**
 * One tax_credit line per tax from the certificates; if they do not add up to the
 * withholding (`expected`, negative cents) the difference goes to `impuestos.retenciones`.
 */
function withholdingLines(
  list: WithholdingCertificate[],
  state: CertState,
  expected: number,
  base: { counterpartTaxId: string | null; issuedInvoiceId: number | null; what: string }
): { lines: ClassifiedLine[]; residual: number } | null {
  if (list.length === 0) return null;
  const byTax = new Map<WithholdingCertificate['tax'], { cents: number; numbers: string[] }>();
  for (const c of list) {
    state.used.add(c.id);
    const e = byTax.get(c.tax) ?? { cents: 0, numbers: [] };
    e.cents += toCents(c.amount);
    e.numbers.push(c.certificateNumber);
    byTax.set(c.tax, e);
  }
  const lines = [...byTax.entries()].map(([tax, e]) =>
    line(-e.cents, 'tax_credit', TAX_CATEGORY[tax], 'invoice', {
      counterpartTaxId: base.counterpartTaxId,
      description: `Retención ${tax.toUpperCase()} ${base.what} (constancia ${e.numbers.join(', ')})`,
      issuedInvoiceId: base.issuedInvoiceId,
      ruleKey: 'fce:withholding',
    })
  );
  const residual = expected - lines.reduce((s, l) => s + l.cents, 0);
  if (residual !== 0) {
    lines.push(
      line(residual, 'tax_credit', 'impuestos.retenciones', 'invoice', {
        counterpartTaxId: base.counterpartTaxId,
        description: `Ajuste de retenciones ${base.what}`,
        issuedInvoiceId: base.issuedInvoiceId,
        ruleKey: 'fce:withholding:adjustment',
      })
    );
  }
  return { lines, residual };
}

/**
 * Collections with no issued invoice (before 2025): rebuilt from the certificates of an
 * agent paid within +-3 days. Total = credited net + withholdings.
 */
function certificateLines(
  m: ClassifiableMovement,
  cents: number,
  taxId: string | null,
  certs: CertState,
  stats: WithholdingStats,
  invoices: IssuedInvoice[],
  used: Set<number>
): ClassifiedLine[] | null {
  const day = dayNumber(m.date);
  const groups = new Map<string, WithholdingCertificate[]>();
  for (const c of certs.all) {
    if (certs.used.has(c.id)) continue;
    if (taxId && c.agentTaxId !== taxId) continue;
    if (Math.abs(dayNumber(c.paymentDate) - day) > 3) continue;
    const k = `${c.agentTaxId}|${c.paymentDate}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const candidates = [...groups.values()]
    .map((list) => {
      const withheld = list.reduce((s, c) => s + toCents(c.amount), 0);
      const ratio = cents / (cents + withheld);
      return { list, withheld, ratio, dayGap: Math.abs(dayNumber(list[0]!.paymentDate) - day) };
    })
    .filter((c) => c.ratio >= 0.7 && c.ratio <= 1)
    .sort(
      (a, b) =>
        a.dayGap - b.dayGap ||
        Math.abs(a.ratio - FCE_TARGET_RATIO) - Math.abs(b.ratio - FCE_TARGET_RATIO)
    );
  const best = candidates[0];
  if (!best || (!taxId && candidates.length > 1)) return null;
  const agent = best.list[0]!.agentTaxId;
  const labels = [
    ...new Set(
      best.list.map(
        (c) =>
          `${c.invoiceType ?? 'Comprobante'} ${String(c.invoicePointOfSale).padStart(4, '0')}-${String(c.invoiceNumber).padStart(8, '0')}`
      )
    ),
  ];
  const what = labels.join(', ');
  // A single invoice that is loaded in issued_invoices: link it instead of rebuilding blindly.
  const refs = new Set(best.list.map((c) => `${c.invoicePointOfSale}-${c.invoiceNumber}`));
  const first = best.list[0]!;
  const linked =
    refs.size === 1
      ? invoices.find(
          (i) =>
            !used.has(i.id) &&
            i.receiverDocNumber === agent &&
            i.pointOfSale === first.invoicePointOfSale &&
            i.invoiceNumber === first.invoiceNumber
        )
      : undefined;
  if (linked) used.add(linked.id);
  const tax = withholdingLines(best.list, certs, -best.withheld, {
    counterpartTaxId: agent,
    issuedInvoiceId: linked?.id ?? null,
    what,
  })!;
  stats.split++;
  stats.fromCertificates++;
  return [
    line(
      cents + best.withheld,
      'income',
      linked && linked.invoiceType !== 201 ? 'cobros.otros' : 'cobros.servicios',
      'invoice',
      {
        counterpartTaxId: agent,
        issuedInvoiceId: linked?.id ?? null,
        description: what,
        ruleKey: 'fce:certificates',
      }
    ),
    ...tax.lines,
  ];
}

function fciLines(
  m: ClassifiableMovement,
  cents: number,
  positions: Map<string, number>,
  opening: number
): ClassifiedLine[] {
  const rule = (extra: Partial<ClassifiedLine> = {}) => ({
    ruleKey: 'generic:fci',
    ...extra,
  });
  let position = positions.get(m.account) ?? toCents(opening);
  let lines: ClassifiedLine[];
  if (cents < 0) {
    // Subscription (or reversal of a redemption): the position grows.
    position += -cents;
    lines = [line(cents, 'internal', 'internos.fci', 'rule', rule())];
  } else {
    const covered = Math.min(cents, Math.max(position, 0));
    position -= covered;
    const excess = cents - covered;
    lines = [];
    if (covered > 0 || excess === 0) {
      lines.push(line(covered, 'internal', 'internos.fci', 'rule', rule()));
    }
    if (excess > 0) {
      lines.push(
        line(excess, 'income', 'financieros.rendimiento_fci', 'fci', {
          ruleKey: 'fci:yield',
          description: 'Rendimiento FCI',
        })
      );
    }
  }
  positions.set(m.account, position);
  return lines;
}
