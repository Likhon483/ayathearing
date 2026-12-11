DROP TABLE IF EXISTS `facebook_comment_logs`;
ALTER TABLE `whatsapp_conversations` DROP INDEX `whatsapp_conversations_channel_idx`;
ALTER TABLE `whatsapp_conversations` DROP COLUMN `external_user_id`;
ALTER TABLE `whatsapp_conversations` DROP COLUMN `channel`;
