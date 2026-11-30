-- Migration: bank statements, silver layer
--
-- Each bronze movement (latest version) is split into lines that add up to its
-- amount. Automatic lines are recomputed; `manual` lines are kept.
-- Loans and their installments feed the classifier.
--
-- Idempotent on purpose: migrations are applied by hand in production
-- (drizzle migration tracking is out of sync there).

CREATE TABLE IF NOT EXISTS `loans` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`account` text NOT NULL,
	`operation` text NOT NULL,
	`name` text NOT NULL,
	`disbursed_at` text NOT NULL,
	`principal` real NOT NULL,
	`disbursement_transaction_number` integer,
	`estimated` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_loan_operation` ON `loans` (`operation`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `loan_installments` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`loan_id` integer NOT NULL,
	`number` integer NOT NULL,
	`due_date` text NOT NULL,
	`transaction_number` integer,
	`capital` real DEFAULT 0 NOT NULL,
	`interest` real DEFAULT 0 NOT NULL,
	`vat` real DEFAULT 0 NOT NULL,
	`vat_extra` real DEFAULT 0 NOT NULL,
	`stamp_tax` real DEFAULT 0 NOT NULL,
	`penalty` real DEFAULT 0 NOT NULL,
	`penalty_vat` real DEFAULT 0 NOT NULL,
	`total` real NOT NULL,
	`estimated` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`loan_id`) REFERENCES `loans`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_loan_installments_loan` ON `loan_installments` (`loan_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_loan_installments_tx` ON `loan_installments` (`transaction_number`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `bank_movement_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`account` text NOT NULL,
	`transaction_number` integer NOT NULL,
	`version` integer NOT NULL,
	`class` text NOT NULL,
	`category` text NOT NULL,
	`amount` real NOT NULL,
	`counterpart_tax_id` text,
	`description` text,
	`issued_invoice_id` integer,
	`loan_installment_id` integer,
	`origin` text NOT NULL,
	`rule_key` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`issued_invoice_id`) REFERENCES `issued_invoices`(`id`),
	FOREIGN KEY (`loan_installment_id`) REFERENCES `loan_installments`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_bank_movement_lines_movement` ON `bank_movement_lines` (`account`, `transaction_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_bank_movement_lines_invoice` ON `bank_movement_lines` (`issued_invoice_id`);
