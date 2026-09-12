CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`volunteer_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`volunteer_id`) REFERENCES `volunteers`(`telegram_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_volunteer_id_idx` ON `sessions` (`volunteer_id`);