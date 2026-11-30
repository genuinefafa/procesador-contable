-- Migration: withholding certificates (constancias de retención)
--
-- Issued by customers when they pay an invoice; they split the withholding of a
-- bank collection by tax. Idempotent on purpose: migrations are applied by hand.

CREATE TABLE IF NOT EXISTS `withholding_certificates` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`agent_tax_id` text NOT NULL,
	`certificate_number` text NOT NULL,
	`tax` text NOT NULL,
	`regime` integer,
	`payment_date` text NOT NULL,
	`invoice_type` text,
	`invoice_point_of_sale` integer NOT NULL,
	`invoice_number` integer NOT NULL,
	`base` real NOT NULL,
	`minimum` real NOT NULL,
	`rate` real NOT NULL,
	`amount` real NOT NULL,
	`source_file` text NOT NULL,
	`sha256` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_withholding_certificate` ON `withholding_certificates` (`agent_tax_id`, `tax`, `certificate_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_withholding_invoice` ON `withholding_certificates` (`agent_tax_id`, `invoice_point_of_sale`, `invoice_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_withholding_payment_date` ON `withholding_certificates` (`payment_date`);
