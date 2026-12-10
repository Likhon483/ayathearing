-- Rollback SQL for drizzle/0001_foamy_gravity.sql
DROP INDEX `orders_source_created_at_idx` ON `orders`;
ALTER TABLE `orders` DROP COLUMN `utm_medium`;
ALTER TABLE `orders` DROP COLUMN `utm_source`;
ALTER TABLE `orders` DROP COLUMN `ad_id`;
ALTER TABLE `orders` DROP COLUMN `adset_id`;
ALTER TABLE `orders` DROP COLUMN `campaign_id`;
ALTER TABLE `orders` DROP COLUMN `fbclid`;
ALTER TABLE `orders` DROP COLUMN `ctwa_clid`;
ALTER TABLE `orders` DROP COLUMN `order_source`;
