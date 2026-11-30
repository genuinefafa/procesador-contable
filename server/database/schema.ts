/**
 * Schema de base de datos usando Drizzle ORM
 * Este schema reemplaza el schema.sql para migraciones automáticas
 */

import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// Forward declarations for circular references (TypeScript only)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare let _expectedInvoices: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare let _facturas: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare let _categories: any;

// =============================================================================
// TEMPLATES DE EXTRACCIÓN
// =============================================================================

const templatesExtraccion = sqliteTable(
  'templates_extraccion',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    nombre: text('nombre').notNull().unique(),
    descripcion: text('descripcion'),
    categoria: text('categoria', {
      enum: ['SOFTWARE_COMERCIAL', 'AFIP_ELECTRONICA', 'MANUAL', 'GENERICO'],
    }).notNull(),

    // Configuración de extracción
    tipoDocumento: text('tipo_documento', {
      enum: ['PDF_DIGITAL', 'PDF_IMAGEN', 'IMAGEN'],
    }).notNull(),
    estrategia: text('estrategia', {
      enum: ['REGEX', 'OCR_ZONES', 'PDF_TEXT', 'HYBRID'],
    }).notNull(),
    configExtraccion: text('config_extraccion').notNull(), // JSON

    // Estadísticas
    emisoresUsando: integer('emisores_usando').default(0),
    facturasProce: integer('facturas_procesadas').default(0),
    facturasExitosas: integer('facturas_exitosas').default(0),
    confianzaPromedio: real('confianza_promedio').default(50.0),
    // Nota: tasa_exito es una columna generada, se crea via SQL en migration

    // Auditoría
    creadoDesdeEmisorCuit: text('creado_desde_emisor_cuit'),
    activo: integer('activo', { mode: 'boolean' }).default(true),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    categoriaIdx: index('idx_templates_categoria').on(table.categoria),
    confianzaIdx: index('idx_templates_confianza').on(table.confianzaPromedio),
    activoIdx: index('idx_templates_activo').on(table.activo),
    nombreIdx: index('idx_templates_nombre').on(table.nombre),
  })
);

export { templatesExtraccion };

// =============================================================================
// EMISORES
// =============================================================================

const emisores = sqliteTable(
  'emisores',
  {
    cuit: text('cuit').primaryKey(), // Formato canónico: 11 dígitos sin guiones
    nombre: text('nombre').notNull(),
    razonSocial: text('razon_social'),
    aliases: text('aliases'), // JSON array

    // Relación con template
    templatePreferidoId: integer('template_preferido_id').references(() => templatesExtraccion.id),
    templateAutoDetectado: integer('template_auto_detectado', { mode: 'boolean' }).default(true),
    configOverride: text('config_override'), // JSON

    // Metadata
    tipoPersona: text('tipo_persona', { enum: ['FISICA', 'JURIDICA'] }),
    activo: integer('activo', { mode: 'boolean' }).default(true),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    nombreIdx: index('idx_emisores_nombre').on(table.nombre),
    templateIdx: index('idx_emisores_template').on(table.templatePreferidoId),
  })
);

export { emisores };

// =============================================================================
// CATEGORÍAS
// =============================================================================

const categories_ = sqliteTable(
  'categories',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull().unique(),
    description: text('description').notNull(),
    active: integer('active', { mode: 'boolean' }).default(true),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  () => ({})
);

export { categories_ as categories };

// =============================================================================
// IMPORTACIÓN DE EXCEL AFIP - LOTES
// =============================================================================

const importBatches_ = sqliteTable('import_batches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  filename: text('filename').notNull(),
  totalRows: integer('total_rows').notNull(),
  importedRows: integer('imported_rows').notNull(),
  skippedRows: integer('skipped_rows').default(0),
  errorRows: integer('error_rows').default(0),
  importDate: text('import_date').default(sql`CURRENT_TIMESTAMP`),
  notes: text('notes'),
});

export { importBatches_ as importBatches };

// =============================================================================
// ARCHIVOS PENDIENTES - ELIMINADA (migración 0011)
// =============================================================================
// Esta tabla YA NO EXISTE. Fue completamente eliminada en migración 0011.
// Reemplazada por: files + file_extraction_results
// NO DESCOMENTAR NI USAR.

// =============================================================================
// FACTURAS ESPERADAS (DESDE EXCEL AFIP)
// =============================================================================

const expectedInvoices_ = sqliteTable(
  'expected_invoices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    importBatchId: integer('import_batch_id').references(() => importBatches_.id, {
      onDelete: 'restrict',
    }),

    // Datos desde Excel AFIP (columnas típicas)
    cuit: text('cuit').notNull(),
    emitterName: text('emitter_name'),
    issueDate: text('issue_date').notNull(),
    invoiceType: integer('invoice_type'), // Código ARCA (1, 6, 11, etc.), null si desconocido
    pointOfSale: integer('point_of_sale').notNull(),
    invoiceNumber: integer('invoice_number').notNull(),
    total: real('total'),

    // Datos adicionales opcionales
    cae: text('cae'),
    caeExpiration: text('cae_expiration'),
    currency: text('currency').default('ARS'),

    // Desglose informado por ARCA (capa bronce, #129). Todas nullable: los Excel
    // viejos / formato simple no las traen.
    netTaxed0: real('net_taxed_0'),
    netTaxed2_5: real('net_taxed_2_5'),
    netTaxed5: real('net_taxed_5'),
    netTaxed10_5: real('net_taxed_10_5'),
    netTaxed21: real('net_taxed_21'),
    netTaxed27: real('net_taxed_27'),
    vat2_5: real('vat_2_5'),
    vat5: real('vat_5'),
    vat10_5: real('vat_10_5'),
    vat21: real('vat_21'),
    vat27: real('vat_27'),
    netTaxedTotal: real('net_taxed_total'),
    netUntaxed: real('net_untaxed'),
    exempt: real('exempt'),
    otherTaxes: real('other_taxes'),
    vatTotal: real('vat_total'),
    exchangeRate: real('exchange_rate'),

    // Estado: pending (sin factura vinculada), matched (con factura vinculada), balanced (en grupo balanceado)
    status: text('status', {
      enum: ['pending', 'matched', 'balanced'],
    }).default('pending'),

    // Categorización
    categoryId: integer('category_id').references(() => categories_.id, {
      onDelete: 'set null',
    }),

    // Metadata
    importDate: text('import_date').default(sql`CURRENT_TIMESTAMP`),
    notes: text('notes'),

    // Balance group: permite agrupar FAC + NCR que se anulan mutuamente
    // NULL = es principal del grupo o no pertenece a grupo
    // ID = apunta al principal del grupo (self-reference)
    balancedWithId: integer('balanced_with_id').references(
      (): AnySQLiteColumn => expectedInvoices_.id,
      {
        onDelete: 'restrict',
      }
    ),
  },
  (table) => ({
    cuitIdx: index('idx_expected_invoices_cuit').on(table.cuit),
    statusIdx: index('idx_expected_invoices_status').on(table.status),
    batchIdx: index('idx_expected_invoices_batch').on(table.importBatchId),
    issueDateIdx: index('idx_expected_invoices_date').on(table.issueDate),
    categoryIdx: index('idx_expected_invoices_category').on(table.categoryId),
    balancedIdx: index('idx_expected_invoices_balanced').on(table.balancedWithId),
    // Same key as findDuplicate in the import (#203)
    uniqueInvoice: uniqueIndex('unique_expected_invoice').on(
      table.cuit,
      table.invoiceType,
      table.pointOfSale,
      table.invoiceNumber
    ),
  })
);

export { expectedInvoices_ as expectedInvoices };

// =============================================================================
// FACTURAS
// =============================================================================

const facturas_ = sqliteTable(
  'facturas',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    emisorCuit: text('emisor_cuit')
      .notNull()
      .references(() => emisores.cuit, { onDelete: 'restrict' }),

    // FK a files (constraint definido en la DB, sin referencia circular en Drizzle)
    fileId: integer('file_id'),

    // Datos de la factura
    fechaEmision: text('fecha_emision').notNull(),
    tipoComprobante: integer('tipo_comprobante'), // Código ARCA (1, 6, 11, etc.), null si desconocido
    puntoVenta: integer('punto_venta').notNull(),
    numeroComprobante: integer('numero_comprobante').notNull(),
    total: real('total'),
    moneda: text('moneda', { enum: ['ARS', 'USD', 'EUR'] }).default('ARS'),

    // Vinculación a datos de origen
    expectedInvoiceId: integer('expected_invoice_id').references(() => expectedInvoices_.id, {
      onDelete: 'set null',
    }),

    // Categorización
    categoryId: integer('category_id').references(() => categories_.id, {
      onDelete: 'set null',
    }),

    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    emisorIdx: index('idx_facturas_emisor').on(table.emisorCuit),
    fechaIdx: index('idx_facturas_fecha').on(table.fechaEmision),
    totalIdx: index('idx_facturas_total').on(table.total),
    // An expected invoice and a file have at most one invoice each (#203)
    expectedInvoiceIdx: uniqueIndex('idx_facturas_expected_invoice')
      .on(table.expectedInvoiceId)
      .where(sql`${table.expectedInvoiceId} IS NOT NULL`),
    fileIdx: uniqueIndex('idx_facturas_file')
      .on(table.fileId)
      .where(sql`${table.fileId} IS NOT NULL`),
    categoryIdx: index('idx_facturas_category').on(table.categoryId),
    uniqueFactura: uniqueIndex('unique_factura').on(
      table.emisorCuit,
      table.tipoComprobante,
      table.puntoVenta,
      table.numeroComprobante
    ),
  })
);

export { facturas_ as facturas };

// =============================================================================
// HISTORIAL DE TEMPLATES POR EMISOR
// =============================================================================

const emisorTemplatesHistorial_ = sqliteTable(
  'emisor_templates_historial',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    emisorCuit: text('emisor_cuit')
      .notNull()
      .references(() => emisores.cuit, { onDelete: 'cascade' }),
    templateId: integer('template_id')
      .notNull()
      .references(() => templatesExtraccion.id, { onDelete: 'cascade' }),

    intentos: integer('intentos').default(0),
    exitos: integer('exitos').default(0),
    fallos: integer('fallos').default(0),

    ultimaPrueba: text('ultima_prueba'),
    promovidoAPreferido: integer('promovido_a_preferido', { mode: 'boolean' }).default(false),
  },
  (table) => ({
    emisorIdx: index('idx_historial_emisor').on(table.emisorCuit),
    templateIdx: index('idx_historial_template').on(table.templateId),
    uniqueEmisorTemplate: index('unique_emisor_template').on(table.emisorCuit, table.templateId),
  })
);

export { emisorTemplatesHistorial_ as emisorTemplatesHistorial };

// =============================================================================
// CORRECCIONES DE FACTURAS
// =============================================================================

const facturasCorrecciones_ = sqliteTable(
  'facturas_correcciones',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    facturaId: integer('factura_id')
      .notNull()
      .references(() => facturas_.id, { onDelete: 'cascade' }),
    campo: text('campo').notNull(),
    valorOriginal: text('valor_original'),
    valorCorregido: text('valor_corregido').notNull(),
    corregidoEn: text('corregido_en').default(sql`CURRENT_TIMESTAMP`),
    aplicadoATemplate: integer('aplicado_a_template', { mode: 'boolean' }).default(false),
  },
  (table) => ({
    facturaIdx: index('idx_correcciones_factura').on(table.facturaId),
    campoIdx: index('idx_correcciones_campo').on(table.campo),
  })
);

export { facturasCorrecciones_ as facturasCorrecciones };

// =============================================================================
// INVOICE TAX LINES (silver layer, #190)
// =============================================================================

/** Tax breakdown concepts. Credit notes are stored with POSITIVE amounts. */
export const TAX_LINE_CONCEPTS = [
  'NET_TAXED',
  'NET_UNTAXED',
  'EXEMPT',
  'VAT',
  'VAT_PERCEPTION',
  'IIBB_PERCEPTION',
  'OTHER_TAXES',
  // Total minus other taxes for documents that do not itemize VAT (B/C/no letter); it is expense, not credit
  'UNDISCRIMINATED',
] as const;

const invoiceTaxLines_ = sqliteTable(
  'invoice_tax_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    invoiceId: integer('invoice_id')
      .notNull()
      .references(() => facturas_.id, { onDelete: 'cascade' }),
    concept: text('concept', { enum: TAX_LINE_CONCEPTS }).notNull(),
    // NET_TAXED/VAT: VAT rate in %. Perceptions/other taxes: optional free rate in %
    rate: real('rate'),
    amount: real('amount').notNull(),
    // Free-form description (perceptions / OTHER_TAXES); jurisdiction for IIBB
    label: text('label'),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    invoiceIdx: index('idx_invoice_tax_lines_invoice').on(table.invoiceId),
  })
);

export { invoiceTaxLines_ as invoiceTaxLines };

// =============================================================================
// RECONCILIATION ACKS (#191) - accepted differences between invoice and ARCA
// =============================================================================

const reconciliationAcks_ = sqliteTable(
  'reconciliation_acks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    invoiceId: integer('invoice_id')
      .notNull()
      .references(() => facturas_.id, { onDelete: 'cascade' }),
    // 'tax_breakdown' today; reusable for other reconciled fields
    kind: text('kind').notNull(),
    // ARCA values at the time the difference was accepted
    arcaFingerprint: text('arca_fingerprint').notNull(),
    note: text('note'),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    invoiceKindUq: uniqueIndex('uq_reconciliation_acks_invoice_kind').on(
      table.invoiceId,
      table.kind
    ),
  })
);

export { reconciliationAcks_ as reconciliationAcks };

// =============================================================================
// ISSUED INVOICES (ARCA "Mis Comprobantes Emitidos") - single layer, ARCA is
// the source of truth for what was issued; a reimport overwrites every field.
// =============================================================================

const issuedInvoices_ = sqliteTable(
  'issued_invoices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    issueDate: text('issue_date').notNull(), // YYYY-MM-DD
    invoiceType: integer('invoice_type').notNull(), // ARCA code (1, 3, 201, ...)
    pointOfSale: integer('point_of_sale').notNull(),
    invoiceNumber: integer('invoice_number').notNull(), // "Número Desde"
    invoiceNumberTo: integer('invoice_number_to'), // "Número Hasta"
    cae: text('cae'),
    receiverDocType: text('receiver_doc_type'),
    receiverDocNumber: text('receiver_doc_number'), // digits only
    receiverName: text('receiver_name'),
    currency: text('currency'),
    exchangeRate: real('exchange_rate'),
    netTaxed0: real('net_taxed_0'),
    netTaxed2_5: real('net_taxed_2_5'),
    netTaxed5: real('net_taxed_5'),
    netTaxed10_5: real('net_taxed_10_5'),
    netTaxed21: real('net_taxed_21'),
    netTaxed27: real('net_taxed_27'),
    vat2_5: real('vat_2_5'),
    vat5: real('vat_5'),
    vat10_5: real('vat_10_5'),
    vat21: real('vat_21'),
    vat27: real('vat_27'),
    netTaxedTotal: real('net_taxed_total'),
    netUntaxed: real('net_untaxed'),
    exempt: real('exempt'),
    otherTaxes: real('other_taxes'),
    vatTotal: real('vat_total'),
    total: real('total'),
    importedAt: text('imported_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    uniqueIssued: uniqueIndex('unique_issued_invoice').on(
      table.invoiceType,
      table.pointOfSale,
      table.invoiceNumber
    ),
    issueDateIdx: index('idx_issued_invoices_date').on(table.issueDate),
  })
);

export { issuedInvoices_ as issuedInvoices };

// =============================================================================
// BANK STATEMENTS - bronze layer, append-only (UPDATE/DELETE blocked by
// triggers, see migration). Input is always the ICBC API JSON; the monthly PDFs
// before the API window are converted once to that JSON (scripts/icbc-pdf-to-json.ts),
// with an invented transaction_number and the PDF line kept in `raw`.
// =============================================================================

/** Where a bronze bank row came from. */
export const BANK_SOURCES = ['icbc_api', 'icbc_pdf_converted'] as const;
export type BankSource = (typeof BANK_SOURCES)[number];

const bankImports_ = sqliteTable(
  'bank_imports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    source: text('source', { enum: BANK_SOURCES }).notNull(),
    filename: text('filename').notNull(),
    sha256: text('sha256').notNull(), // of the imported bytes
    account: text('account').notNull(), // as printed by the bank, e.g. 0000/00000000/00
    periodFrom: text('period_from').notNull(), // YYYY-MM-DD
    periodTo: text('period_to').notNull(),
    rowCount: integer('row_count').notNull(), // movements in the file
    newCount: integer('new_count').notNull(), // rows inserted by this import
    importedAt: text('imported_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    uniqueSha: uniqueIndex('unique_bank_import_sha').on(table.sha256),
  })
);

export { bankImports_ as bankImports };

const bankMovements_ = sqliteTable(
  'bank_movements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    importId: integer('import_id') // import that brought this version
      .notNull()
      .references(() => bankImports_.id),
    source: text('source', { enum: BANK_SOURCES }).notNull(),
    account: text('account').notNull(),
    transactionNumber: integer('transaction_number').notNull(), // bank sequence; invented if converted
    version: integer('version').notNull(), // 1, then +1 each time the bank changes the row
    contentHash: text('content_hash').notNull(), // sha256 of the row content
    date: text('date').notNull(), // YYYY-MM-DD (accounting date)
    valueDate: text('value_date'),
    operatedAt: text('operated_at'), // ISO local datetime; API only, does not order
    concept: text('concept').notNull(),
    conceptCode: text('concept_code'),
    ticket: text('ticket'), // API ticketNumber = PDF COMPROBANTE
    amount: real('amount').notNull(), // signed: debits are negative
    balance: real('balance').notNull(), // after this movement (computed if converted)
    channel: text('channel'),
    counterpartName: text('counterpart_name'),
    counterpartTaxId: text('counterpart_tax_id'), // digits only
    counterpartCbu: text('counterpart_cbu'),
    counterpartBank: text('counterpart_bank'),
    reasonCode: text('reason_code'),
    reason: text('reason'),
    raw: text('raw').notNull(), // untouched JSON element (with the PDF line if converted)
  },
  (table) => ({
    uniqueVersion: uniqueIndex('unique_bank_movement_version').on(
      table.account,
      table.transactionNumber,
      table.version
    ),
    dateIdx: index('idx_bank_movements_date').on(table.date),
    ticketIdx: index('idx_bank_movements_ticket').on(table.ticket),
    importIdx: index('idx_bank_movements_import').on(table.importId),
  })
);

export { bankMovements_ as bankMovements };

// =============================================================================
// TIPOS TYPESCRIPT
// =============================================================================

export type TemplateExtraccion = typeof templatesExtraccion.$inferSelect;
export type NewTemplateExtraccion = typeof templatesExtraccion.$inferInsert;

export type Emisor = typeof emisores.$inferSelect;
export type NewEmisor = typeof emisores.$inferInsert;

export type Factura = typeof facturas_.$inferSelect;
export type NewFactura = typeof facturas_.$inferInsert;

export type EmisorTemplateHistorial = typeof emisorTemplatesHistorial_.$inferSelect;
export type NewEmisorTemplateHistorial = typeof emisorTemplatesHistorial_.$inferInsert;

export type FacturaCorreccion = typeof facturasCorrecciones_.$inferSelect;
export type NewFacturaCorreccion = typeof facturasCorrecciones_.$inferInsert;

export type InvoiceTaxLine = typeof invoiceTaxLines_.$inferSelect;
export type NewInvoiceTaxLine = typeof invoiceTaxLines_.$inferInsert;

export type ReconciliationAck = typeof reconciliationAcks_.$inferSelect;
export type NewReconciliationAck = typeof reconciliationAcks_.$inferInsert;

// NOTA: PendingFile types fueron eliminados - usar File types

export type ImportBatch = typeof importBatches_.$inferSelect;
export type NewImportBatch = typeof importBatches_.$inferInsert;

export type ExpectedInvoice = typeof expectedInvoices_.$inferSelect;
export type NewExpectedInvoice = typeof expectedInvoices_.$inferInsert;

export type IssuedInvoice = typeof issuedInvoices_.$inferSelect;
export type NewIssuedInvoice = typeof issuedInvoices_.$inferInsert;

export type BankImport = typeof bankImports_.$inferSelect;
export type NewBankImport = typeof bankImports_.$inferInsert;

export type BankMovement = typeof bankMovements_.$inferSelect;
export type NewBankMovement = typeof bankMovements_.$inferInsert;

export type Category = typeof categories_.$inferSelect;
export type NewCategory = typeof categories_.$inferInsert;

// =============================================================================
// FILES (reemplaza pending_files)
// =============================================================================

const files_ = sqliteTable(
  'files',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),

    // Metadatos del archivo
    originalFilename: text('original_filename').notNull(),
    fileType: text('file_type', {
      enum: ['PDF_DIGITAL', 'PDF_IMAGEN', 'IMAGEN', 'HEIC'],
    }).notNull(),
    fileSize: integer('file_size'),
    fileHash: text('file_hash').notNull().unique(), // SHA-256
    storagePath: text('storage_path').notNull(), // Ruta relativa a data/

    // Estado simple
    status: text('status', {
      enum: ['uploaded', 'processed'],
    })
      .notNull()
      .default('uploaded'),
    // uploaded: recién subido, visible en tab "Archivos subidos"
    // processed: ya tiene factura asociada

    // Categorización (puede pre-asignarse antes de crear factura)
    categoryId: integer('category_id').references(() => categories_.id, {
      onDelete: 'set null',
    }),

    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    statusIdx: index('idx_files_status').on(table.status),
    hashIdx: index('idx_files_hash').on(table.fileHash),
    createdIdx: index('idx_files_created').on(table.createdAt),
    categoryIdx: index('idx_files_category').on(table.categoryId),
  })
);

export { files_ as files };

// =============================================================================
// FILE EXTRACTION RESULTS (nueva tabla)
// =============================================================================

const fileExtractionResults_ = sqliteTable(
  'file_extraction_results',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    fileId: integer('file_id')
      .notNull()
      .references(() => files_.id, {
        onDelete: 'cascade',
      }),

    // Datos extraídos automáticamente
    extractedCuit: text('extracted_cuit'),
    extractedDate: text('extracted_date'), // ISO YYYY-MM-DD
    extractedTotal: real('extracted_total'),
    extractedType: integer('extracted_type'), // Código ARCA
    extractedPointOfSale: integer('extracted_point_of_sale'),
    extractedInvoiceNumber: integer('extracted_invoice_number'),

    // Metadata de extracción
    confidence: integer('confidence'), // 0-100
    method: text('method'), // 'PDF_TEXT', 'OCR', 'TEMPLATE', 'PDF_TEXT+OCR'
    templateId: integer('template_id').references(() => templatesExtraccion.id, {
      onDelete: 'set null',
    }),
    errors: text('errors'), // JSON con errores

    extractedAt: text('extracted_at').default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    fileIdx: index('idx_file_extraction_file').on(table.fileId),
    cuitIdx: index('idx_file_extraction_cuit').on(table.extractedCuit),
    dateIdx: index('idx_file_extraction_date').on(table.extractedDate),
    // Unique constraint: one extraction per method per file
    fileMethodIdx: uniqueIndex('idx_file_extraction_file_method').on(table.fileId, table.method),
  })
);

export { fileExtractionResults_ as fileExtractionResults };

export type File = typeof files_.$inferSelect;
export type NewFile = typeof files_.$inferInsert;

export type FileExtractionResult = typeof fileExtractionResults_.$inferSelect;
export type NewFileExtractionResult = typeof fileExtractionResults_.$inferInsert;

// =============================================================================
// BANK STATEMENTS - silver layer: each bronze movement (latest version) is split
// into lines that add up exactly to its amount. Automatic lines are recomputed
// (deleted and regenerated); `manual` lines are never touched by a recompute.
// =============================================================================

export const BANK_LINE_CLASSES = ['income', 'expense', 'internal', 'tax_credit', 'refund'] as const;
export type BankLineClass = (typeof BANK_LINE_CLASSES)[number];

export const BANK_LINE_ORIGINS = ['rule', 'loan', 'invoice', 'fci', 'manual', 'sheet'] as const;
export type BankLineOrigin = (typeof BANK_LINE_ORIGINS)[number];

/** `low`: decided only by the spreadsheet category; the rest is `high`. */
export const BANK_LINE_CONFIDENCES = ['high', 'low'] as const;
export type BankLineConfidence = (typeof BANK_LINE_CONFIDENCES)[number];

const loans_ = sqliteTable(
  'loans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    account: text('account').notNull(),
    operation: text('operation').notNull(), // free text id, e.g. "covid-2020"
    name: text('name').notNull(),
    disbursedAt: text('disbursed_at').notNull(), // YYYY-MM-DD
    principal: real('principal').notNull(),
    disbursementTransactionNumber: integer('disbursement_transaction_number'),
    estimated: integer('estimated', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => ({
    uniqueOperation: uniqueIndex('unique_loan_operation').on(table.operation),
  })
);

export { loans_ as loans };

const loanInstallments_ = sqliteTable(
  'loan_installments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    loanId: integer('loan_id')
      .notNull()
      .references(() => loans_.id),
    number: integer('number').notNull(),
    dueDate: text('due_date').notNull(),
    transactionNumber: integer('transaction_number'), // bronze debit that pays it
    capital: real('capital').notNull().default(0),
    interest: real('interest').notNull().default(0),
    vat: real('vat').notNull().default(0),
    vatExtra: real('vat_extra').notNull().default(0),
    stampTax: real('stamp_tax').notNull().default(0),
    penalty: real('penalty').notNull().default(0),
    penaltyVat: real('penalty_vat').notNull().default(0),
    total: real('total').notNull(),
    estimated: integer('estimated', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => ({
    loanIdx: index('idx_loan_installments_loan').on(table.loanId),
    txIdx: index('idx_loan_installments_tx').on(table.transactionNumber),
  })
);

export { loanInstallments_ as loanInstallments };

const bankMovementLines_ = sqliteTable(
  'bank_movement_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    account: text('account').notNull(),
    transactionNumber: integer('transaction_number').notNull(),
    version: integer('version').notNull(), // bronze version the line was computed on
    class: text('class', { enum: BANK_LINE_CLASSES }).notNull(),
    category: text('category').notNull(), // group.sub, see bank-categories.ts
    amount: real('amount').notNull(), // signed like the movement
    counterpartTaxId: text('counterpart_tax_id'),
    description: text('description'),
    issuedInvoiceId: integer('issued_invoice_id').references(() => issuedInvoices_.id),
    loanInstallmentId: integer('loan_installment_id').references(() => loanInstallments_.id),
    origin: text('origin', { enum: BANK_LINE_ORIGINS }).notNull(),
    ruleKey: text('rule_key'),
    confidence: text('confidence', { enum: BANK_LINE_CONFIDENCES }).notNull().default('high'),
    createdAt: text('created_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    movementIdx: index('idx_bank_movement_lines_movement').on(
      table.account,
      table.transactionNumber
    ),
    invoiceIdx: index('idx_bank_movement_lines_invoice').on(table.issuedInvoiceId),
  })
);

export { bankMovementLines_ as bankMovementLines };

export type Loan = typeof loans_.$inferSelect;
export type NewLoan = typeof loans_.$inferInsert;
export type LoanInstallment = typeof loanInstallments_.$inferSelect;
export type NewLoanInstallment = typeof loanInstallments_.$inferInsert;
export type BankMovementLine = typeof bankMovementLines_.$inferSelect;
export type NewBankMovementLine = typeof bankMovementLines_.$inferInsert;

// =============================================================================
// WITHHOLDING CERTIFICATES - "constancias de retención" issued by customers when
// they pay an invoice; used to split the withholding of a collection by tax.
// =============================================================================

export const WITHHOLDING_TAXES = ['iva', 'iibb', 'ganancias', 'suss'] as const;
export type WithholdingTax = (typeof WITHHOLDING_TAXES)[number];

const withholdingCertificates_ = sqliteTable(
  'withholding_certificates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    agentTaxId: text('agent_tax_id').notNull(), // digits only
    certificateNumber: text('certificate_number').notNull(),
    tax: text('tax', { enum: WITHHOLDING_TAXES }).notNull(),
    regime: integer('regime'),
    paymentDate: text('payment_date').notNull(), // YYYY-MM-DD
    invoiceType: text('invoice_type'), // as printed, e.g. FC DE CREDITO ELECTRONICA MIPYME
    invoicePointOfSale: integer('invoice_point_of_sale').notNull(),
    invoiceNumber: integer('invoice_number').notNull(),
    base: real('base').notNull(),
    minimum: real('minimum').notNull(),
    rate: real('rate').notNull(), // percent, e.g. 1.5
    amount: real('amount').notNull(),
    sourceFile: text('source_file').notNull(),
    sha256: text('sha256').notNull(), // of the PDF
    createdAt: text('created_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => ({
    uniqueCertificate: uniqueIndex('unique_withholding_certificate').on(
      table.agentTaxId,
      table.tax,
      table.certificateNumber
    ),
    invoiceIdx: index('idx_withholding_invoice').on(
      table.agentTaxId,
      table.invoicePointOfSale,
      table.invoiceNumber
    ),
    dateIdx: index('idx_withholding_payment_date').on(table.paymentDate),
  })
);

export { withholdingCertificates_ as withholdingCertificates };

export type WithholdingCertificate = typeof withholdingCertificates_.$inferSelect;
export type NewWithholdingCertificate = typeof withholdingCertificates_.$inferInsert;

// =============================================================================
// BANK SHEET HINTS - rows of the manual spreadsheet matched to bronze movements.
// Reloaded entirely on every import (the sheet keeps changing).
// =============================================================================

const bankSheetHints_ = sqliteTable(
  'bank_sheet_hints',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    account: text('account').notNull(),
    transactionNumber: integer('transaction_number').notNull(),
    sheetDate: text('sheet_date').notNull(), // YYYY-MM-DD
    sheetDescription: text('sheet_description'), // "Descripcion INTERNA"
    sheetBankDescription: text('sheet_bank_description'), // "Descipción BANCO"
    sheetCat: text('sheet_cat'),
    sheetAmount: real('sheet_amount').notNull(), // credit - debit
    sourceFile: text('source_file').notNull(),
    sha256: text('sha256').notNull(),
  },
  (table) => ({
    uniqueMovement: uniqueIndex('unique_bank_sheet_hint').on(
      table.account,
      table.transactionNumber
    ),
  })
);

export { bankSheetHints_ as bankSheetHints };

export type BankSheetHint = typeof bankSheetHints_.$inferSelect;
export type NewBankSheetHint = typeof bankSheetHints_.$inferInsert;
