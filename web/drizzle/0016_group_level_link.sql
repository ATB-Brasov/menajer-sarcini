ALTER TABLE `groups` ADD `link_kind` text DEFAULT 'org' NOT NULL;--> statement-breakpoint
ALTER TABLE `groups` ADD `link_id` integer DEFAULT 1 NOT NULL;