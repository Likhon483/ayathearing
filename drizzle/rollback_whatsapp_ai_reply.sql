-- Rollback SQL for drizzle/0003_shiny_outlaw_kid.sql
ALTER TABLE `whatsapp_messages` DROP COLUMN `sender_type`;
DROP TABLE IF EXISTS `app_settings`;
