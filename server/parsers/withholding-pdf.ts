/**
 * Parser of "constancias de retención" (withholding certificates) text, as
 * extracted by pdf-parse. One PDF holds several certificates, one per tax.
 */

import type { NewWithholdingCertificate, WithholdingTax } from '../database/schema.js';

export type ParsedCertificate = Omit<
  NewWithholdingCertificate,
  'id' | 'sourceFile' | 'sha256' | 'createdAt'
>;

export interface ParsedWithholdingText {
  certificates: ParsedCertificate[];
  /** Blocks that looked like a certificate but could not be parsed. */
  issues: string[];
}

const TAXES: Array<[RegExp, WithholdingTax]> = [
  [/VALOR AGREGADO/, 'iva'],
  [/INGRESOS BRUTOS/, 'iibb'],
  [/GANANCIAS/, 'ganancias'],
  [/S\.?I\.?J\.?P/, 'suss'],
];

function amount(text: string | undefined): number | null {
  if (!text) return null;
  // 1.234,56 -> 1234.56; 1.234 (no comma, dot groups of 3) is a thousands separator
  const plain = /^\d{1,3}(\.\d{3})+$/.test(text) ? text.replaceAll('.', '') : text;
  const n = Number(plain.includes(',') ? plain.replaceAll('.', '').replace(',', '.') : plain);
  return Number.isFinite(n) ? n : null;
}

const grab = (block: string, re: RegExp): string | undefined => re.exec(block)?.[1]?.trim();

function parseBlock(block: string): ParsedCertificate | string {
  const number = grab(block, /N[º°o]\s*CONSTANCIA:\s*(\S+)/);
  const agent = grab(block, /AGENTE DE RETENCION[^\n]*?C\.U\.I\.T\.\s*:\s*([\d-]+)/);
  const taxName = grab(block, /CONSTANCIA DE RETENCION\s+(.+)/);
  const tax = taxName ? TAXES.find(([re]) => re.test(taxName.toUpperCase()))?.[1] : undefined;
  const date = /FECHA PAGO\s+(\d{2})-(\d{2})-(\d{4})/.exec(block);
  const invoice = /FECHA PAGO[^\n]*\n\s*(.+?)\s+(\d{4})-(\d{8})\s*(?:\n|$)/.exec(block);
  const base = amount(grab(block, /Base Imponible\s*([\d.,]+)/));
  const minimum = amount(grab(block, /M[ií]nimo No Imponible\s*([\d.,]+)/));
  const rate = amount(grab(block, /TASA APLICADA\s*([\d.,]+)\s*%/));
  const total = amount(grab(block, /RETENCION CALCULADA\s*([\d.,]+)/));
  const missing = Object.entries({ number, agent, tax, date, invoice, base, minimum, rate, total })
    .filter(([, v]) => v == null)
    .map(([k]) => k);
  if (missing.length > 0 || !date || !invoice) {
    return `${number ?? '?'}: faltan ${missing.join(', ')}`;
  }
  if ((block.match(/FECHA PAGO/g) ?? []).length > 1) {
    return `${number}: la constancia lista más de un comprobante`;
  }
  return {
    agentTaxId: agent!.replace(/\D/g, ''),
    certificateNumber: number!,
    tax: tax!,
    regime: Number(grab(block, /REGIMEN DE RETENCION\s+(\d+)/)) || null,
    paymentDate: `${date[3]}-${date[2]}-${date[1]}`,
    invoiceType: invoice[1]!.trim(),
    invoicePointOfSale: Number(invoice[2]),
    invoiceNumber: Number(invoice[3]),
    base: base!,
    minimum: minimum!,
    rate: rate!,
    amount: total!,
  };
}

export function parseWithholdingText(text: string): ParsedWithholdingText {
  const starts = [...text.matchAll(/N[º°o]\s*CONSTANCIA:/g)].map((m) => m.index);
  const result: ParsedWithholdingText = { certificates: [], issues: [] };
  if (starts.length === 0) {
    result.issues.push('No se encontraron constancias de retención');
    return result;
  }
  starts.forEach((start, i) => {
    // The certificate number sits at the end of the first header line: take from the line start.
    const lineStart = text.lastIndexOf('\n', start) + 1;
    const end = i + 1 < starts.length ? text.lastIndexOf('\n', starts[i + 1]) + 1 : text.length;
    const parsed = parseBlock(text.slice(lineStart, end));
    if (typeof parsed === 'string') result.issues.push(parsed);
    else result.certificates.push(parsed);
  });
  return result;
}
