CREATE TABLE `whatsapp_conversations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`wa_phone` varchar(20) NOT NULL,
	`customer_name` varchar(160),
	`ctwa_clid` varchar(255),
	`ad_id` varchar(100),
	`headline` varchar(255),
	`last_message_at` timestamp NOT NULL DEFAULT (now()),
	`auto_order_id` int,
	`status` enum('open','ordered','closed') NOT NULL DEFAULT 'open',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `whatsapp_conversations_id` PRIMARY KEY(`id`),
	CONSTRAINT `whatsapp_conversations_wa_phone_uidx` UNIQUE(`wa_phone`)
);
--> statement-breakpoint
CREATE TABLE `whatsapp_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`conversation_id` int NOT NULL,
	`wa_message_id` varchar(128) NOT NULL,
	`direction` enum('inbound','outbound') NOT NULL,
	`body` text NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `whatsapp_messages_id` PRIMARY KEY(`id`),
	CONSTRAINT `whatsapp_messages_wa_msg_id_uidx` UNIQUE(`wa_message_id`)
);
--> statement-breakpoint
ALTER TABLE `whatsapp_conversations` ADD CONSTRAINT `whatsapp_conversations_auto_order_id_orders_id_fk` FOREIGN KEY (`auto_order_id`) REFERENCES `orders`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_messages` ADD CONSTRAINT `whatsapp_messages_conversation_id_whatsapp_conversations_id_fk` FOREIGN KEY (`conversation_id`) REFERENCES `whatsapp_conversations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `whatsapp_conversations_last_msg_idx` ON `whatsapp_conversations` (`last_message_at`);--> statement-breakpoint
CREATE INDEX `whatsapp_conversations_status_idx` ON `whatsapp_conversations` (`status`);--> statement-breakpoint
CREATE INDEX `whatsapp_messages_conversation_id_idx` ON `whatsapp_messages` (`conversation_id`);