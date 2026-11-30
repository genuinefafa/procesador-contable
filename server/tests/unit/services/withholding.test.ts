/**
 * Withholding certificates: text parser and use in the classifier.
 * Fictitious text with the same shape as the real certificates.
 */

import { describe, it, expect } from 'vitest';
import { parseWithholdingText } from '../../../parsers/withholding-pdf.js';
import {
  classifyMovements,
  EMPTY_RULES,
  movementKey,
  type ClassifiableMovement,
} from '../../../services/bank-classify.service.js';
import type { IssuedInvoice, WithholdingCertificate } from '../../../database/schema.js';

const AGENT = '30123456789';

function certText(
  n: number,
  taxTitle: string,
  base: string,
  min: string,
  rate: string,
  ret: string,
  regime = 29
): string {
  return `AGENTE SA                                               Nº CONSTANCIA:   0001-2026-${n}
CALLE FALSA 123
 
AGENTE DE RETENCION 047-15-0011-2                                                                           C.U.I.T. : 30-12345678-9
 
CONSTANCIA DE RETENCION   ${taxTitle}
REGIMEN DE RETENCION   ${regime}    REGIMEN DE PRUEBA
   Resolución 1
 
Retenido: CLIENTE SA
C.U.I.T.: 20123456789
 
FECHA PAGO 10-03-2026
FC DE CREDITO ELECTRONICA MIPYME 0002-00000088
Base Imponible${base}
Mínimo No Imponible${min}
Base Cálculo${base}
TASA APLICADA${rate}%
RETENCION CALCULADA${ret}
La retención efectuada será incluída en la declaración jurada
`;
}

const TEXT = [
  certText(1, 'IMPUESTO AL VALOR AGREGADO', '1000000,00', '0,00', '16,80', '168000,00', 212),
  certText(2, 'IMPUESTO SOBRE LOS INGRESOS BRUTOS', '1000000,00', '0,00', '1,50', '15000,00'),
  certText(3, 'IMPUESTO AL LAS GANANCIAS', '1000000,00', '67170,00', '2,00', '18656,60', 94),
  certText(4, 'S.I.J.P.', '1000000,00', '0,00', '1,00', '10000,00', 755),
].join('\n');

describe('withholding certificate parser', () => {
  it('parses one certificate per tax', () => {
    const r = parseWithholdingText(TEXT);
    expect(r.issues).toEqual([]);
    expect(r.certificates.map((c) => [c.tax, c.amount, c.regime])).toEqual([
      ['iva', 168000, 212],
      ['iibb', 15000, 29],
      ['ganancias', 18656.6, 94],
      ['suss', 10000, 755],
    ]);
    expect(r.certificates[0]).toMatchObject({
      agentTaxId: AGENT,
      certificateNumber: '0001-2026-1',
      paymentDate: '2026-03-10',
      invoiceType: 'FC DE CREDITO ELECTRONICA MIPYME',
      invoicePointOfSale: 2,
      invoiceNumber: 88,
      rate: 16.8,
    });
    expect(r.certificates[2]).toMatchObject({ minimum: 67170 });
  });

  it('reports blocks it cannot parse and non-certificates', () => {
    expect(parseWithholdingText('Echeq Emitido').issues).toHaveLength(1);
    const broken = TEXT.replace('RETENCION CALCULADA168000,00', '');
    const r = parseWithholdingText(broken);
    expect(r.certificates).toHaveLength(3);
    expect(r.issues[0]).toMatch(/faltan total/);
  });
});

describe('withholding split in the classifier', () => {
  const certs = parseWithholdingText(TEXT).certificates.map(
    (c, i) => ({ ...c, id: i + 1 }) as WithholdingCertificate
  );
  // credited = 1.210.000 - 211.656,60 = 998.343,40 when all four are withheld
  const total = 1210000;
  const credited = 998343.4;
  const mov = (over: Partial<ClassifiableMovement> = {}): ClassifiableMovement => ({
    account: '0001/00000001/01',
    transactionNumber: 1,
    version: 1,
    date: '2026-03-10',
    concept: 'TRANS PAG PROV',
    amount: credited,
    counterpartTaxId: null,
    reason: null,
    ...over,
  });
  const invoice = {
    id: 7,
    issueDate: '2026-03-01',
    invoiceType: 201,
    pointOfSale: 2,
    invoiceNumber: 88,
    receiverDocNumber: AGENT,
    total,
  } as IssuedInvoice;

  it('splits the retention by tax when a certificate set matches the invoice', () => {
    const m = mov({ counterpartTaxId: AGENT });
    const r = classifyMovements([m], {
      rules: EMPTY_RULES,
      loans: [],
      invoices: [invoice],
      withholdings: certs,
    });
    const lines = r.lines.get(movementKey(m.account, m.transactionNumber))!;
    expect(lines.map((l) => [l.category, l.cents])).toEqual([
      ['cobros.servicios', 121000000],
      ['impuestos.iva', -16800000],
      ['impuestos.iibb', -1500000],
      ['impuestos.ganancias', -1865660],
      ['impuestos.suss', -1000000],
    ]);
    expect(lines.reduce((s, l) => s + l.cents, 0)).toBe(99834340);
    expect(r.withholdings).toMatchObject({ split: 1, residuals: [] });
  });

  it('leaves a residue line when the certificates do not close', () => {
    const m = mov({ counterpartTaxId: AGENT, amount: credited - 10 });
    const r = classifyMovements([m], {
      rules: EMPTY_RULES,
      loans: [],
      invoices: [invoice],
      withholdings: certs,
    });
    const lines = r.lines.get(movementKey(m.account, m.transactionNumber))!;
    const adj = lines.at(-1)!;
    expect(adj).toMatchObject({ category: 'impuestos.retenciones', cents: -1000 });
    expect(lines.reduce((s, l) => s + l.cents, 0)).toBe(99834340 - 1000);
    expect(r.withholdings.residuals).toEqual([
      { account: m.account, transactionNumber: 1, cents: -1000 },
    ]);
  });

  it('rebuilds a collection without issued invoice from certificates within 3 days', () => {
    const m = mov({ counterpartTaxId: AGENT, date: '2026-03-12' });
    const r = classifyMovements([m], {
      rules: EMPTY_RULES,
      loans: [],
      invoices: [],
      withholdings: certs,
    });
    const lines = r.lines.get(movementKey(m.account, m.transactionNumber))!;
    expect(lines[0]).toMatchObject({ category: 'cobros.servicios', cents: 121000000 });
    expect(lines[0]!.description).toContain('0002-00000088');
    expect(lines.reduce((s, l) => s + l.cents, 0)).toBe(99834340);
    expect(r.withholdings).toMatchObject({ split: 1, fromCertificates: 1 });
    // out of the +-3 day window: generic rule
    const far = mov({ counterpartTaxId: AGENT, date: '2026-03-20' });
    const r2 = classifyMovements([far], {
      rules: EMPTY_RULES,
      loans: [],
      invoices: [],
      withholdings: certs,
    });
    expect(r2.lines.get(movementKey(far.account, far.transactionNumber))).toHaveLength(1);
  });
});

describe('payroll rules', () => {
  it('classifies payroll credits as sueldos', () => {
    const m: ClassifiableMovement = {
      account: 'A',
      transactionNumber: 1,
      version: 1,
      date: '2026-03-10',
      concept: 'ACREDITACION SUELDO SIST AB',
      amount: -100,
      counterpartTaxId: null,
      reason: null,
    };
    const r = classifyMovements([m], { rules: EMPTY_RULES, loans: [], invoices: [] });
    expect(r.lines.get('A|1')?.[0]).toMatchObject({ class: 'expense', category: 'sueldos' });
  });
});

describe('review fixes', () => {
  it('reads dot-grouped amounts without a comma as thousands', () => {
    const text = certText(9, 'S.I.J.P.', '1.234', '0,00', '1,00', '12,34', 755);
    expect(parseWithholdingText(text).certificates[0]?.base).toBe(1234);
  });

  it('links the issued invoice when a certificate-only collection finds it', () => {
    const certs = parseWithholdingText(TEXT).certificates.map(
      (c, i) => ({ ...c, id: i + 1 }) as WithholdingCertificate
    );
    // ratio 0.825 of the invoice total but the movement date is far from the invoice window
    const invoice = {
      id: 7,
      issueDate: '2025-01-01',
      invoiceType: 201,
      pointOfSale: 2,
      invoiceNumber: 88,
      receiverDocNumber: AGENT,
      total: 1210000,
    } as IssuedInvoice;
    const m: ClassifiableMovement = {
      account: 'A',
      transactionNumber: 1,
      version: 1,
      date: '2026-03-10',
      concept: 'TRANS PAG PROV',
      amount: 998343.4,
      counterpartTaxId: AGENT,
      reason: null,
    };
    const r = classifyMovements([m], {
      rules: EMPTY_RULES,
      loans: [],
      invoices: [invoice],
      withholdings: certs,
    });
    const lines = r.lines.get('A|1')!;
    expect(lines.every((l) => l.issuedInvoiceId === 7)).toBe(true);
    expect(lines.reduce((s, l) => s + l.cents, 0)).toBe(99834340);
  });
});
