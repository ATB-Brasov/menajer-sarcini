INSERT INTO `project_members` (`project_id`, `member_id`, `created_at`)
SELECT `project_id`, `volunteer_id`, `created_at` FROM `project_followers`;
