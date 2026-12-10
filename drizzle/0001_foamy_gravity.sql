ALTER TABLE `orders` ADD `order_source` varchar(20) DEFAULT 'website' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `ctwa_clid` varchar(255);--> statement-breakpoint
ALTER TABLE `orders` ADD `fbclid` varchar(255);--> statement-breakpoint
ALTER TABLE `orders` ADD `campaign_id` varchar(100);--> statement-breakpoint
ALTER TABLE `orders` ADD `adset_id` varchar(100);--> statement-breakpoint
ALTER TABLE `orders` ADD `ad_id` varchar(100);--> statement-breakpoint
ALTER TABLE `orders` ADD `utm_source` varchar(100);--> statement-breakpoint
ALTER TABLE `orders` ADD `utm_medium` varchar(100);--> statement-breakpoint
CREATE INDEX `orders_source_created_at_idx` ON `orders` (`order_source`,`created_at`);