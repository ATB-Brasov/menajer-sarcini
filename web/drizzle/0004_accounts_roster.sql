CREATE TABLE `chat_members` (
	`chat_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`first_name` text,
	`last_name` text,
	`username` text,
	`status` text DEFAULT 'member' NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`chat_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `chat_members_chat_id_idx` ON `chat_members` (`chat_id`);--> statement-breakpoint
CREATE TABLE `groups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chat_id` integer NOT NULL,
	`title` text,
	`department` text,
	`default_tags` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `groups_chat_id_idx` ON `groups` (`chat_id`);--> statement-breakpoint
CREATE TABLE `__new_volunteers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`telegram_id` integer,
	`first_name` text,
	`last_name` text,
	`username` text,
	`email` text,
	`role` text DEFAULT 'volunteer' NOT NULL,
	`points` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`password_hash` text,
	`must_set_password` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_volunteers` ("id", "telegram_id", "first_name", "last_name", "username", "role", "points", "created_at") SELECT ROW_NUMBER() OVER (ORDER BY "telegram_id"), "telegram_id", "first_name", "last_name", "username", "role", "points", "created_at" FROM `volunteers`;
--> statement-breakpoint
CREATE TABLE `__new_tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'idle' NOT NULL,
	`points` integer DEFAULT 1 NOT NULL,
	`assignee_id` integer,
	`deadline` text,
	`started_at` text,
	`finished_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`assignee_id`) REFERENCES `__new_volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_tasks` ("id", "title", "description", "status", "points", "assignee_id", "deadline", "started_at", "finished_at", "created_at") SELECT "id", "title", "description", "status", "points", (SELECT "id" FROM `__new_volunteers` WHERE "telegram_id" = "tasks"."assignee_id"), "deadline", "started_at", "finished_at", "created_at" FROM `tasks`;
--> statement-breakpoint
CREATE TABLE `__new_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` integer NOT NULL,
	`author_id` integer,
	`text` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `__new_tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_id`) REFERENCES `__new_volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_notes` ("id", "task_id", "author_id", "text", "created_at") SELECT "id", "task_id", (SELECT "id" FROM `__new_volunteers` WHERE "telegram_id" = "notes"."author_id"), "text", "created_at" FROM `notes`;
--> statement-breakpoint
CREATE TABLE `__new_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`volunteer_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`volunteer_id`) REFERENCES `__new_volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_sessions` ("token_hash", "volunteer_id", "created_at", "expires_at") SELECT "token_hash", (SELECT "id" FROM `__new_volunteers` WHERE "telegram_id" = "sessions"."volunteer_id"), "created_at", "expires_at" FROM `sessions`;
--> statement-breakpoint
DROP TABLE `notes`;--> statement-breakpoint
DROP TABLE `sessions`;--> statement-breakpoint
DROP TABLE `tasks`;--> statement-breakpoint
DROP TABLE `volunteers`;--> statement-breakpoint
ALTER TABLE `__new_volunteers` RENAME TO `volunteers`;--> statement-breakpoint
ALTER TABLE `__new_tasks` RENAME TO `tasks`;--> statement-breakpoint
ALTER TABLE `__new_notes` RENAME TO `notes`;--> statement-breakpoint
ALTER TABLE `__new_sessions` RENAME TO `sessions`;--> statement-breakpoint
CREATE INDEX `notes_task_id_idx` ON `notes` (`task_id`);--> statement-breakpoint
CREATE INDEX `sessions_volunteer_id_idx` ON `sessions` (`volunteer_id`);--> statement-breakpoint
CREATE INDEX `tasks_status_idx` ON `tasks` (`status`);--> statement-breakpoint
CREATE INDEX `tasks_assignee_id_idx` ON `tasks` (`assignee_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `volunteers_telegram_id_idx` ON `volunteers` (`telegram_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `volunteers_email_idx` ON `volunteers` (`email`);