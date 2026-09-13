ALTER TABLE `tasks` ADD `group_chat_id` integer;--> statement-breakpoint
CREATE INDEX `tasks_group_chat_id_idx` ON `tasks` (`group_chat_id`);
