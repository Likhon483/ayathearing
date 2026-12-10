CREATE TABLE `whatsapp_media_library` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(120) NOT NULL,
	`media_type` varchar(16) NOT NULL,
	`source_url` varchar(500),
	`mime_type` varchar(64) NOT NULL,
	`caption` varchar(500),
	`meta_media_id` varchar(128),
	`meta_media_uploaded_at` timestamp,
	`auto_send_trigger` varchar(32) NOT NULL DEFAULT 'none',
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `whatsapp_media_library_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_wa_media_trigger_sort` ON `whatsapp_media_library` (`auto_send_trigger`,`sort_order`);