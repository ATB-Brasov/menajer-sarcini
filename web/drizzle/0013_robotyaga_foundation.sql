CREATE TABLE `department_members` (
	`department_id` integer NOT NULL,
	`member_id` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`department_id`, `member_id`),
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `department_members_member_id_idx` ON `department_members` (`member_id`);--> statement-breakpoint
CREATE TABLE `departments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`org_id` integer DEFAULT 1 NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `departments_org_name_idx` ON `departments` (`org_id`,`name`);--> statement-breakpoint
CREATE TABLE `notification_overrides` (
	`member_id` integer NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_id` integer NOT NULL,
	`mode` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`member_id`, `scope_kind`, `scope_id`),
	FOREIGN KEY (`member_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `notification_overrides_lookup_idx` ON `notification_overrides` (`scope_kind`,`scope_id`);--> statement-breakpoint
CREATE TABLE `organisations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `project_departments` (
	`project_id` integer NOT NULL,
	`department_id` integer NOT NULL,
	PRIMARY KEY(`project_id`, `department_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_departments_department_id_idx` ON `project_departments` (`department_id`);--> statement-breakpoint
CREATE TABLE `project_leads` (
	`project_id` integer NOT NULL,
	`member_id` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `member_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_leads_member_id_idx` ON `project_leads` (`member_id`);--> statement-breakpoint
CREATE TABLE `project_members` (
	`project_id` integer NOT NULL,
	`member_id` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `member_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_members_member_id_idx` ON `project_members` (`member_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`org_id` integer DEFAULT 1 NOT NULL,
	`name` text NOT NULL,
	`scope_kind` text DEFAULT 'global' NOT NULL,
	`scope_id` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_scope_name_idx` ON `tags` (`org_id`,`scope_kind`,`scope_id`,`name`);--> statement-breakpoint
CREATE INDEX `tags_name_idx` ON `tags` (`org_id`,`name`);--> statement-breakpoint
CREATE TABLE `task_shares` (
	`task_id` integer NOT NULL,
	`department_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text,
	PRIMARY KEY(`task_id`, `department_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_shares_department_idx` ON `task_shares` (`department_id`);--> statement-breakpoint
CREATE TABLE `task_suggestions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` integer NOT NULL,
	`suggested_by` integer NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`decided_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`suggested_by`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_suggestions_task_idx` ON `task_suggestions` (`task_id`);--> statement-breakpoint
CREATE TABLE `taskmaster_scopes` (
	`member_id` integer NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_id` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`member_id`, `scope_kind`, `scope_id`),
	FOREIGN KEY (`member_id`) REFERENCES `volunteers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `taskmaster_scopes_lookup_idx` ON `taskmaster_scopes` (`scope_kind`,`scope_id`);--> statement-breakpoint
DROP INDEX `volunteers_telegram_id_idx`;--> statement-breakpoint
ALTER TABLE `volunteers` ADD `org_id` integer DEFAULT 1 NOT NULL REFERENCES organisations(id);--> statement-breakpoint
CREATE UNIQUE INDEX `volunteers_telegram_id_idx` ON `volunteers` (`org_id`,`telegram_id`);--> statement-breakpoint
ALTER TABLE `groups` ADD `org_id` integer DEFAULT 1 NOT NULL REFERENCES organisations(id);--> statement-breakpoint
ALTER TABLE `notifications` ADD `org_id` integer DEFAULT 1 NOT NULL REFERENCES organisations(id);--> statement-breakpoint
ALTER TABLE `points_events` ADD `org_id` integer DEFAULT 1 NOT NULL REFERENCES organisations(id);--> statement-breakpoint
ALTER TABLE `projects` ADD `org_id` integer DEFAULT 1 NOT NULL REFERENCES organisations(id);--> statement-breakpoint
ALTER TABLE `projects` ADD `scope` text DEFAULT 'global' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `org_id` integer DEFAULT 1 NOT NULL REFERENCES organisations(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `root_kind` text DEFAULT 'global' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `root_id` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `created_by` integer REFERENCES volunteers(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `global_visible` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `tasks_root_idx` ON `tasks` (`org_id`,`root_kind`,`root_id`);--> statement-breakpoint
INSERT INTO `organisations` (`id`, `name`, `created_at`) VALUES (1, 'Organizația', strftime('%Y-%m-%dT%H:%M:%fZ','now'));--> statement-breakpoint
UPDATE `tasks` SET `created_by` = (SELECT `id` FROM `volunteers` WHERE `role` = 'owner' ORDER BY `id` LIMIT 1) WHERE `created_by` IS NULL;--> statement-breakpoint
UPDATE `tasks` SET `root_kind` = 'project', `root_id` = `project_id` WHERE `project_id` IS NOT NULL AND `root_kind` = 'global' AND `root_id` IS NULL;--> statement-breakpoint
INSERT INTO `project_leads` (`project_id`, `member_id`, `created_at`) SELECT `id`, `created_by`, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM `projects` WHERE `created_by` IS NOT NULL ON CONFLICT DO NOTHING;