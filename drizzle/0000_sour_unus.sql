CREATE TABLE `admin_users` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`email` varchar(190) NOT NULL,
	`password_hash` varchar(255) NOT NULL,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `admin_users_id` PRIMARY KEY(`id`),
	CONSTRAINT `admin_users_email_uidx` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `meta_event_outbox` (
	`id` int AUTO_INCREMENT NOT NULL,
	`order_id` int NOT NULL,
	`event_name` varchar(64) NOT NULL,
	`event_id` varchar(128) NOT NULL,
	`payload_json` text NOT NULL,
	`status` enum('pending','sent','failed') NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`last_error` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`sent_at` timestamp,
	CONSTRAINT `meta_event_outbox_id` PRIMARY KEY(`id`),
	CONSTRAINT `meta_event_outbox_event_id_uidx` UNIQUE(`event_id`)
);
--> statement-breakpoint
CREATE TABLE `order_status_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`order_id` int NOT NULL,
	`old_status` varchar(32) NOT NULL,
	`new_status` varchar(32) NOT NULL,
	`changed_by_admin_id` int,
	`note` varchar(500),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `order_status_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`order_number` varchar(32) NOT NULL,
	`product_id` int NOT NULL,
	`product_slug` varchar(120) NOT NULL,
	`product_name` varchar(255) NOT NULL,
	`unit_price` int NOT NULL,
	`quantity` int NOT NULL,
	`delivery_charge` int NOT NULL,
	`total_amount` int NOT NULL,
	`customer_name` varchar(160) NOT NULL,
	`phone` varchar(20) NOT NULL,
	`district` varchar(100) NOT NULL,
	`upazila` varchar(100) NOT NULL,
	`full_address` text NOT NULL,
	`note` text,
	`status` enum('placed','confirmed','processing','shipped','delivered','cancelled','returned') NOT NULL DEFAULT 'placed',
	`idempotency_key` varchar(128) NOT NULL,
	`event_id` varchar(128) NOT NULL,
	`fbp` varchar(255),
	`fbc` varchar(255),
	`client_ip` varchar(64),
	`user_agent` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `orders_order_number_uidx` UNIQUE(`order_number`),
	CONSTRAINT `orders_idempotency_key_uidx` UNIQUE(`idempotency_key`),
	CONSTRAINT `orders_event_id_uidx` UNIQUE(`event_id`)
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` int AUTO_INCREMENT NOT NULL,
	`slug` varchar(120) NOT NULL,
	`name` varchar(255) NOT NULL,
	`subtitle` text NOT NULL,
	`offer_price` int NOT NULL,
	`regular_price` int NOT NULL,
	`delivery_charge` int NOT NULL DEFAULT 0,
	`warranty_text` varchar(255) NOT NULL,
	`delivery_time_text` varchar(255) NOT NULL,
	`max_qty` int NOT NULL DEFAULT 5,
	`is_active` boolean NOT NULL DEFAULT true,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `products_id` PRIMARY KEY(`id`),
	CONSTRAINT `products_slug_uidx` UNIQUE(`slug`)
);
--> statement-breakpoint
ALTER TABLE `meta_event_outbox` ADD CONSTRAINT `meta_event_outbox_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `meta_event_outbox_status_idx` ON `meta_event_outbox` (`status`);--> statement-breakpoint
CREATE INDEX `meta_event_outbox_order_id_idx` ON `meta_event_outbox` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_status_history_order_id_idx` ON `order_status_history` (`order_id`);--> statement-breakpoint
CREATE INDEX `orders_phone_idx` ON `orders` (`phone`);--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);--> statement-breakpoint
CREATE INDEX `orders_created_at_idx` ON `orders` (`created_at`);