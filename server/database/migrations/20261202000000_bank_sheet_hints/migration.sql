-- Migration: bank sheet hints
--
-- Rows of the manual spreadsheet matched to bronze movements (by amount and date).
-- The recipient written there is reliable for transfers. The table is reloaded
-- entirely on every import. Idempotent on purpose: migrations are applied by hand.

CREATE TABLE IF NOT EXISTS `bank_sheet_hints` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`account` text NOT NULL,
	`transaction_number` integer NOT NULL,
	`sheet_date` text NOT NULL,
	`sheet_description` text,
	`sheet_bank_description` text,
	`sheet_cat` text,
	`sheet_amount` real NOT NULL,
	`source_file` text NOT NULL,
	`sha256` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_bank_sheet_hint` ON `bank_sheet_hints` (`account`, `transaction_number`);
