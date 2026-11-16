DROP INDEX "chat_members_chat_id_idx";--> statement-breakpoint
DROP INDEX "department_members_member_id_idx";--> statement-breakpoint
DROP INDEX "departments_org_name_idx";--> statement-breakpoint
DROP INDEX "groups_chat_id_idx";--> statement-breakpoint
DROP INDEX "notes_task_id_idx";--> statement-breakpoint
DROP INDEX "notification_overrides_lookup_idx";--> statement-breakpoint
DROP INDEX "notifications_volunteer_id_idx";--> statement-breakpoint
DROP INDEX "points_events_volunteer_id_idx";--> statement-breakpoint
DROP INDEX "project_departments_department_id_idx";--> statement-breakpoint
DROP INDEX "project_followers_volunteer_id_idx";--> statement-breakpoint
DROP INDEX "project_leads_member_id_idx";--> statement-breakpoint
DROP INDEX "project_members_member_id_idx";--> statement-breakpoint
DROP INDEX "sessions_volunteer_id_idx";--> statement-breakpoint
DROP INDEX "tags_scope_name_idx";--> statement-breakpoint
DROP INDEX "tags_name_idx";--> statement-breakpoint
DROP INDEX "task_assignees_volunteer_id_idx";--> statement-breakpoint
DROP INDEX "task_candidates_volunteer_id_idx";--> statement-breakpoint
DROP INDEX "task_deps_blocked_by_id_idx";--> statement-breakpoint
DROP INDEX "task_shares_department_idx";--> statement-breakpoint
DROP INDEX "task_suggestions_task_idx";--> statement-breakpoint
DROP INDEX "taskmaster_scopes_lookup_idx";--> statement-breakpoint
DROP INDEX "tasks_status_idx";--> statement-breakpoint
DROP INDEX "tasks_assignee_id_idx";--> statement-breakpoint
DROP INDEX "tasks_group_chat_id_idx";--> statement-breakpoint
DROP INDEX "tasks_parent_id_idx";--> statement-breakpoint
DROP INDEX "tasks_project_id_idx";--> statement-breakpoint
DROP INDEX "tasks_root_idx";--> statement-breakpoint
DROP INDEX "volunteers_telegram_id_idx";--> statement-breakpoint
DROP INDEX "volunteers_email_idx";--> statement-breakpoint
ALTER TABLE `volunteers` ALTER COLUMN "role" TO "role" text NOT NULL DEFAULT 'member';--> statement-breakpoint
CREATE INDEX `chat_members_chat_id_idx` ON `chat_members` (`chat_id`);--> statement-breakpoint
CREATE INDEX `department_members_member_id_idx` ON `department_members` (`member_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `departments_org_name_idx` ON `departments` (`org_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `groups_chat_id_idx` ON `groups` (`chat_id`);--> statement-breakpoint
CREATE INDEX `notes_task_id_idx` ON `notes` (`task_id`);--> statement-breakpoint
CREATE INDEX `notification_overrides_lookup_idx` ON `notification_overrides` (`scope_kind`,`scope_id`);--> statement-breakpoint
CREATE INDEX `notifications_volunteer_id_idx` ON `notifications` (`volunteer_id`);--> statement-breakpoint
CREATE INDEX `points_events_volunteer_id_idx` ON `points_events` (`volunteer_id`);--> statement-breakpoint
CREATE INDEX `project_departments_department_id_idx` ON `project_departments` (`department_id`);--> statement-breakpoint
CREATE INDEX `project_followers_volunteer_id_idx` ON `project_followers` (`volunteer_id`);--> statement-breakpoint
CREATE INDEX `project_leads_member_id_idx` ON `project_leads` (`member_id`);--> statement-breakpoint
CREATE INDEX `project_members_member_id_idx` ON `project_members` (`member_id`);--> statement-breakpoint
CREATE INDEX `sessions_volunteer_id_idx` ON `sessions` (`volunteer_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tags_scope_name_idx` ON `tags` (`org_id`,`scope_kind`,`scope_id`,`name`);--> statement-breakpoint
CREATE INDEX `tags_name_idx` ON `tags` (`org_id`,`name`);--> statement-breakpoint
CREATE INDEX `task_assignees_volunteer_id_idx` ON `task_assignees` (`volunteer_id`);--> statement-breakpoint
CREATE INDEX `task_candidates_volunteer_id_idx` ON `task_candidates` (`volunteer_id`);--> statement-breakpoint
CREATE INDEX `task_deps_blocked_by_id_idx` ON `task_deps` (`blocked_by_id`);--> statement-breakpoint
CREATE INDEX `task_shares_department_idx` ON `task_shares` (`department_id`);--> statement-breakpoint
CREATE INDEX `task_suggestions_task_idx` ON `task_suggestions` (`task_id`);--> statement-breakpoint
CREATE INDEX `taskmaster_scopes_lookup_idx` ON `taskmaster_scopes` (`scope_kind`,`scope_id`);--> statement-breakpoint
CREATE INDEX `tasks_status_idx` ON `tasks` (`status`);--> statement-breakpoint
CREATE INDEX `tasks_assignee_id_idx` ON `tasks` (`assignee_id`);--> statement-breakpoint
CREATE INDEX `tasks_group_chat_id_idx` ON `tasks` (`group_chat_id`);--> statement-breakpoint
CREATE INDEX `tasks_parent_id_idx` ON `tasks` (`parent_id`);--> statement-breakpoint
CREATE INDEX `tasks_project_id_idx` ON `tasks` (`project_id`);--> statement-breakpoint
CREATE INDEX `tasks_root_idx` ON `tasks` (`org_id`,`root_kind`,`root_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `volunteers_telegram_id_idx` ON `volunteers` (`org_id`,`telegram_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `volunteers_email_idx` ON `volunteers` (`email`);--> statement-breakpoint
UPDATE `volunteers` SET `role` = CASE `role` WHEN 'admin' THEN 'administrator' WHEN 'volunteer' THEN 'member' ELSE `role` END WHERE `role` IN ('admin','volunteer');