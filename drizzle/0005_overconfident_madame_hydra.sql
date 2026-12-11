CREATE TABLE `visitor_attributions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`session_key` varchar(128),
	`phone` varchar(20),
	`customer_name` varchar(160),
	`city` varchar(100),
	`fbp` varchar(255),
	`fbc` varchar(255),
	`fbclid` varchar(255),
	`client_ip` varchar(64),
	`user_agent` text,
	`source_url` varchar(500),
	`last_event_name` varchar(40),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `visitor_attributions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_visitor_attr_phone` ON `visitor_attributions` (`phone`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_visitor_attr_session` ON `visitor_attributions` (`session_key`);--> statement-breakpoint
CREATE INDEX `idx_visitor_attr_ip_time` ON `visitor_attributions` (`client_ip`,`created_at`);