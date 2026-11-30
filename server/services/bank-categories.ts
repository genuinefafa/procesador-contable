/**
 * Fixed catalog of silver-layer classes and categories (exported for the UI).
 */

import type { BankLineClass } from '../database/schema.js';

export const BANK_CLASS_LABELS: Record<BankLineClass, string> = {
  income: 'Ingreso',
  expense: 'Egreso',
  internal: 'Interno / financiación',
  tax_credit: 'Impuesto a cuenta',
  refund: 'Devolución a socios',
};

export const BANK_CATEGORY_LABELS = {
  'cobros.servicios': 'Cobros - Servicios',
  'cobros.precio_fijo': 'Cobros - Precio fijo',
  'cobros.subsidios': 'Cobros - Subsidios',
  'cobros.otros': 'Cobros - Otros',
  sueldos: 'Sueldos',
  honorarios: 'Honorarios',
  'proveedores.infraestructura': 'Proveedores - Infraestructura',
  'proveedores.comercial': 'Proveedores - Comercial',
  'proveedores.actividades': 'Proveedores - Actividades',
  'proveedores.otros': 'Proveedores - Otros',
  'impuestos.iva': 'Impuestos - IVA',
  'impuestos.suss': 'Impuestos - SUSS',
  'impuestos.ganancias': 'Impuestos - Ganancias',
  'impuestos.iibb': 'Impuestos - Ingresos Brutos',
  'impuestos.cheque': 'Impuestos - Débitos y créditos',
  'impuestos.retenciones': 'Impuestos - Retenciones',
  'impuestos.otros': 'Impuestos - Otros',
  'financieros.comisiones': 'Financieros - Comisiones',
  'financieros.intereses': 'Financieros - Intereses',
  'financieros.rendimiento_fci': 'Financieros - Rendimiento FCI',
  'internos.fci': 'Internos - FCI',
  'internos.inversion': 'Internos - Cuenta de inversión',
  'internos.prestamo_alta': 'Internos - Alta de préstamo',
  'internos.prestamo_capital': 'Internos - Capital de préstamo',
  devoluciones: 'Devoluciones',
} as const;

export type BankCategory = keyof typeof BANK_CATEGORY_LABELS;

export const BANK_CATEGORIES = Object.keys(BANK_CATEGORY_LABELS) as BankCategory[];

export function isBankCategory(value: string): value is BankCategory {
  return value in BANK_CATEGORY_LABELS;
}

/** Classes each category accepts (reversals may flip the sign, so income/expense overlap). */
export const BANK_CATEGORY_CLASSES: Record<BankCategory, BankLineClass[]> = {
  'cobros.servicios': ['income'],
  'cobros.precio_fijo': ['income'],
  'cobros.subsidios': ['income'],
  'cobros.otros': ['income'],
  sueldos: ['expense'],
  honorarios: ['expense'],
  'proveedores.infraestructura': ['expense'],
  'proveedores.comercial': ['expense'],
  'proveedores.actividades': ['expense'],
  'proveedores.otros': ['expense'],
  'impuestos.iva': ['tax_credit', 'expense'],
  'impuestos.suss': ['expense', 'tax_credit'],
  'impuestos.ganancias': ['expense', 'tax_credit'],
  'impuestos.iibb': ['tax_credit', 'expense'],
  'impuestos.cheque': ['expense'],
  'impuestos.retenciones': ['tax_credit'],
  'impuestos.otros': ['expense', 'tax_credit'],
  'financieros.comisiones': ['expense'],
  'financieros.intereses': ['expense'],
  'financieros.rendimiento_fci': ['income'],
  'internos.fci': ['internal'],
  'internos.inversion': ['internal'],
  'internos.prestamo_alta': ['internal'],
  'internos.prestamo_capital': ['internal'],
  devoluciones: ['refund'],
};

export const isCategoryClassValid = (category: BankCategory, cls: BankLineClass): boolean =>
  BANK_CATEGORY_CLASSES[category].includes(cls);
