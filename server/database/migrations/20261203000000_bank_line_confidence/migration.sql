-- Migration: confidence of silver lines
--
-- `low` marks lines decided only by the spreadsheet category (rule_key sheet:cat:*);
-- everything else is `high`. Idempotent on purpose: migrations are applied by hand
-- (ALTER TABLE has no IF NOT EXISTS, so the guard is the migration tracking by hand).

ALTER TABLE `bank_movement_lines` ADD `confidence` text DEFAULT 'high' NOT NULL;
--> statement-breakpoint
UPDATE `bank_movement_lines` SET `confidence` = 'low' WHERE `rule_key` LIKE 'sheet:cat:%';
