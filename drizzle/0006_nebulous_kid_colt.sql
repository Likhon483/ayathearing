CREATE TABLE `facebook_comment_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`comment_id` varchar(128) NOT NULL,
	`post_id` varchar(128),
	`parent_comment_id` varchar(128),
	`commenter_id` varchar(128) NOT NULL,
	`commenter_name` varchar(160),
	`comment_text` text NOT NULL,
	`public_reply_text` text,
	`public_reply_id` varchar(128),
	`private_dm_sent` boolean NOT NULL DEFAULT false,
	`private_dm_text` text,
	`status` varchar(32) NOT NULL,
	`error_message` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `facebook_comment_logs_id` PRIMARY KEY(`id`),
	CONSTRAINT `facebook_comment_logs_comment_id_uidx` UNIQUE(`comment_id`)
);
--> statement-breakpoint
ALTER TABLE `whatsapp_conversations` MODIFY COLUMN `wa_phone` varchar(64) NOT NULL;--> statement-breakpoint
ALTER TABLE `whatsapp_conversations` MODIFY COLUMN `ad_id` varchar(128);--> statement-breakpoint
ALTER TABLE `whatsapp_conversations` ADD `channel` varchar(24) DEFAULT 'whatsapp' NOT NULL;--> statement-breakpoint
ALTER TABLE `whatsapp_conversations` ADD `external_user_id` varchar(128);--> statement-breakpoint
CREATE INDEX `facebook_comment_logs_created_idx` ON `facebook_comment_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `whatsapp_conversations_channel_idx` ON `whatsapp_conversations` (`channel`,`wa_phone`);