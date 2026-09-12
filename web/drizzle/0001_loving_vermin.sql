ALTER TABLE `volunteers` ADD `first_name` text;--> statement-breakpoint
ALTER TABLE `volunteers` ADD `last_name` text;--> statement-breakpoint
ALTER TABLE `volunteers` ADD `username` text;--> statement-breakpoint
ALTER TABLE `volunteers` ADD `role` text DEFAULT 'volunteer' NOT NULL;--> statement-breakpoint
ALTER TABLE `volunteers` ADD `created_at` text;--> statement-breakpoint
UPDATE `volunteers` SET `created_at` = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE `created_at` IS NULL;--> statement-breakpoint
CREATE INDEX `notes_task_id_idx` ON `notes` (`task_id`);--> statement-breakpoint
DELETE FROM `notes` WHERE `author_id` IS NOT NULL AND `author_id` NOT IN (SELECT `telegram_id` FROM `volunteers`);--> statement-breakpoint
ALTER TABLE `notes` ALTER COLUMN "author_id" TO "author_id" integer REFERENCES volunteers(telegram_id) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `tasks_status_idx` ON `tasks` (`status`);--> statement-breakpoint
CREATE INDEX `tasks_assignee_id_idx` ON `tasks` (`assignee_id`);
