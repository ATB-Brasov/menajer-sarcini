CREATE TABLE `points_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`volunteer_id` integer NOT NULL,
	`task_id` integer NOT NULL,
	`amount` integer NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`volunteer_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `points_events_volunteer_id_idx` ON `points_events` (`volunteer_id`);--> statement-breakpoint
CREATE TABLE `project_followers` (
	`project_id` integer NOT NULL,
	`volunteer_id` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `volunteer_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`volunteer_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_followers_volunteer_id_idx` ON `project_followers` (`volunteer_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`created_by` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `task_assignees` (
	`task_id` integer NOT NULL,
	`volunteer_id` integer NOT NULL,
	PRIMARY KEY(`task_id`, `volunteer_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`volunteer_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_assignees_volunteer_id_idx` ON `task_assignees` (`volunteer_id`);--> statement-breakpoint
CREATE TABLE `task_candidates` (
	`task_id` integer NOT NULL,
	`volunteer_id` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`task_id`, `volunteer_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`volunteer_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_candidates_volunteer_id_idx` ON `task_candidates` (`volunteer_id`);--> statement-breakpoint
CREATE TABLE `task_deps` (
	`task_id` integer NOT NULL,
	`blocked_by_id` integer NOT NULL,
	PRIMARY KEY(`task_id`, `blocked_by_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`blocked_by_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_deps_blocked_by_id_idx` ON `task_deps` (`blocked_by_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `urgency` text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `kind` text DEFAULT 'task' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `start_date` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `parent_id` integer REFERENCES tasks(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `project_id` integer REFERENCES projects(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `needed_assignees` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `requires_approval` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `recurrence` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `tags` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `reminded_at` text;--> statement-breakpoint
CREATE INDEX `tasks_parent_id_idx` ON `tasks` (`parent_id`);--> statement-breakpoint
CREATE INDEX `tasks_project_id_idx` ON `tasks` (`project_id`);--> statement-breakpoint
-- Data migration: legacy single assignees become task_assignees rows.
-- Existing points stay untouched (already-earned history is not re-based).
INSERT INTO `task_assignees` (`task_id`, `volunteer_id`)
SELECT `id`, `assignee_id` FROM `tasks` WHERE `assignee_id` IS NOT NULL;