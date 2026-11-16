ALTER TABLE `tasks` RENAME COLUMN `urgency` TO `importance`;
UPDATE `tasks` SET `importance` = 'recommended' WHERE `importance` = 'low';
UPDATE `tasks` SET `importance` = 'urgent' WHERE `importance` = 'high';
