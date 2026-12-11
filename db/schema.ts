import {
  boolean,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const ORDER_STATUS_VALUES = [
  "placed",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
] as const;

export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number];

export const ORDER_SOURCE_VALUES = ["website", "whatsapp", "manual"] as const;

export type OrderSource = (typeof ORDER_SOURCE_VALUES)[number];

export const META_OUTBOX_STATUS_VALUES = ["pending", "sent", "failed"] as const;

export type MetaOutboxStatus = (typeof META_OUTBOX_STATUS_VALUES)[number];

export const WHATSAPP_CONVERSATION_STATUS_VALUES = [
  "open",
  "ordered",
  "closed",
] as const;

export type WhatsappConversationStatus =
  (typeof WHATSAPP_CONVERSATION_STATUS_VALUES)[number];

export const CONVERSATION_CHANNEL_VALUES = [
  "whatsapp",
  "messenger",
] as const;

export type ConversationChannel = (typeof CONVERSATION_CHANNEL_VALUES)[number];

export const WHATSAPP_MESSAGE_DIRECTION_VALUES = [
  "inbound",
  "outbound",
] as const;

export type WhatsappMessageDirection =
  (typeof WHATSAPP_MESSAGE_DIRECTION_VALUES)[number];

export const products = mysqlTable(
  "products",
  {
    id: int("id").autoincrement().primaryKey(),
    slug: varchar("slug", { length: 120 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    subtitle: text("subtitle").notNull(),
    offer_price: int("offer_price").notNull(),
    regular_price: int("regular_price").notNull(),
    delivery_charge: int("delivery_charge").notNull().default(0),
    warranty_text: varchar("warranty_text", { length: 255 }).notNull(),
    delivery_time_text: varchar("delivery_time_text", { length: 255 }).notNull(),
    max_qty: int("max_qty").notNull().default(5),
    is_active: boolean("is_active").notNull().default(true),
    updated_at: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [uniqueIndex("products_slug_uidx").on(table.slug)],
);

export const orders = mysqlTable(
  "orders",
  {
    id: int("id").autoincrement().primaryKey(),
    order_number: varchar("order_number", { length: 32 }).notNull(),
    product_id: int("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    product_slug: varchar("product_slug", { length: 120 }).notNull(),
    product_name: varchar("product_name", { length: 255 }).notNull(),
    unit_price: int("unit_price").notNull(),
    quantity: int("quantity").notNull(),
    delivery_charge: int("delivery_charge").notNull(),
    total_amount: int("total_amount").notNull(),
    customer_name: varchar("customer_name", { length: 160 }).notNull(),
    phone: varchar("phone", { length: 20 }).notNull(),
    district: varchar("district", { length: 100 }).notNull(),
    upazila: varchar("upazila", { length: 100 }).notNull(),
    full_address: text("full_address").notNull(),
    note: text("note"),
    status: mysqlEnum("status", ORDER_STATUS_VALUES).notNull().default("placed"),
    order_source: varchar("order_source", { length: 20 })
      .$type<OrderSource>()
      .notNull()
      .default("website"),
    ctwa_clid: varchar("ctwa_clid", { length: 255 }),
    fbclid: varchar("fbclid", { length: 255 }),
    idempotency_key: varchar("idempotency_key", { length: 128 }).notNull(),
    event_id: varchar("event_id", { length: 128 }).notNull(),
    fbp: varchar("fbp", { length: 255 }),
    fbc: varchar("fbc", { length: 255 }),
    campaign_id: varchar("campaign_id", { length: 100 }),
    adset_id: varchar("adset_id", { length: 100 }),
    ad_id: varchar("ad_id", { length: 100 }),
    utm_source: varchar("utm_source", { length: 100 }),
    utm_medium: varchar("utm_medium", { length: 100 }),
    client_ip: varchar("client_ip", { length: 64 }),
    user_agent: text("user_agent"),
    created_at: timestamp("created_at").defaultNow().notNull(),
    updated_at: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    uniqueIndex("orders_order_number_uidx").on(table.order_number),
    uniqueIndex("orders_idempotency_key_uidx").on(table.idempotency_key),
    uniqueIndex("orders_event_id_uidx").on(table.event_id),
    index("orders_phone_idx").on(table.phone),
    index("orders_status_idx").on(table.status),
    index("orders_created_at_idx").on(table.created_at),
    index("orders_source_created_at_idx").on(table.order_source, table.created_at),
  ],
);

export const orderStatusHistory = mysqlTable(
  "order_status_history",
  {
    id: int("id").autoincrement().primaryKey(),
    order_id: int("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    old_status: varchar("old_status", { length: 32 }).notNull(),
    new_status: varchar("new_status", { length: 32 }).notNull(),
    changed_by_admin_id: int("changed_by_admin_id"),
    note: varchar("note", { length: 500 }),
    created_at: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("order_status_history_order_id_idx").on(table.order_id)],
);

export const adminUsers = mysqlTable(
  "admin_users",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    email: varchar("email", { length: 190 }).notNull(),
    password_hash: varchar("password_hash", { length: 255 }).notNull(),
    is_active: boolean("is_active").notNull().default(true),
    created_at: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("admin_users_email_uidx").on(table.email)],
);

export const metaEventOutbox = mysqlTable(
  "meta_event_outbox",
  {
    id: int("id").autoincrement().primaryKey(),
    order_id: int("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    event_name: varchar("event_name", { length: 64 }).notNull(),
    event_id: varchar("event_id", { length: 128 }).notNull(),
    payload_json: text("payload_json").notNull(),
    status: mysqlEnum("status", META_OUTBOX_STATUS_VALUES).notNull().default("pending"),
    attempts: int("attempts").notNull().default(0),
    last_error: text("last_error"),
    created_at: timestamp("created_at").defaultNow().notNull(),
    sent_at: timestamp("sent_at"),
  },
  (table) => [
    uniqueIndex("meta_event_outbox_event_id_uidx").on(table.event_id),
    index("meta_event_outbox_status_idx").on(table.status),
    index("meta_event_outbox_order_id_idx").on(table.order_id),
  ],
);

export const whatsappConversations = mysqlTable(
  "whatsapp_conversations",
  {
    id: int("id").autoincrement().primaryKey(),
    channel: varchar("channel", { length: 24 })
      .$type<ConversationChannel>()
      .notNull()
      .default("whatsapp"),
    wa_phone: varchar("wa_phone", { length: 64 }).notNull(),
    external_user_id: varchar("external_user_id", { length: 128 }),
    customer_name: varchar("customer_name", { length: 160 }),
    ctwa_clid: varchar("ctwa_clid", { length: 255 }),
    ad_id: varchar("ad_id", { length: 128 }),
    headline: varchar("headline", { length: 255 }),
    last_message_at: timestamp("last_message_at").defaultNow().notNull(),
    auto_order_id: int("auto_order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    status: mysqlEnum("status", WHATSAPP_CONVERSATION_STATUS_VALUES)
      .notNull()
      .default("open"),
    created_at: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("whatsapp_conversations_wa_phone_uidx").on(table.wa_phone),
    index("whatsapp_conversations_channel_idx").on(
      table.channel,
      table.wa_phone,
    ),
    index("whatsapp_conversations_last_msg_idx").on(table.last_message_at),
    index("whatsapp_conversations_status_idx").on(table.status),
  ],
);

export const whatsappMessages = mysqlTable(
  "whatsapp_messages",
  {
    id: int("id").autoincrement().primaryKey(),
    conversation_id: int("conversation_id")
      .notNull()
      .references(() => whatsappConversations.id, { onDelete: "cascade" }),
    wa_message_id: varchar("wa_message_id", { length: 128 }).notNull(),
    direction: mysqlEnum("direction", WHATSAPP_MESSAGE_DIRECTION_VALUES).notNull(),
    sender_type: varchar("sender_type", { length: 16 }),
    body: text("body").notNull(),
    created_at: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("whatsapp_messages_wa_msg_id_uidx").on(table.wa_message_id),
    index("whatsapp_messages_conversation_id_idx").on(table.conversation_id),
  ],
);

export const appSettings = mysqlTable("app_settings", {
  setting_key: varchar("setting_key", { length: 100 }).primaryKey(),
  setting_value: varchar("setting_value", { length: 500 }).notNull(),
  updated_at: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export const MEDIA_TYPE_VALUES = ["image", "video"] as const;
export type MediaType = (typeof MEDIA_TYPE_VALUES)[number];

export const AUTO_SEND_TRIGGER_VALUES = [
  "none",
  "photo",
  "video",
  "both",
] as const;
export type AutoSendTrigger = (typeof AUTO_SEND_TRIGGER_VALUES)[number];

export const whatsappMediaLibrary = mysqlTable(
  "whatsapp_media_library",
  {
    id: int("id").autoincrement().primaryKey(),
    title: varchar("title", { length: 120 }).notNull(),
    media_type: varchar("media_type", { length: 16 })
      .$type<MediaType>()
      .notNull(),
    source_url: varchar("source_url", { length: 500 }),
    mime_type: varchar("mime_type", { length: 64 }).notNull(),
    caption: varchar("caption", { length: 500 }),
    meta_media_id: varchar("meta_media_id", { length: 128 }),
    meta_media_uploaded_at: timestamp("meta_media_uploaded_at"),
    auto_send_trigger: varchar("auto_send_trigger", { length: 32 })
      .$type<AutoSendTrigger>()
      .notNull()
      .default("none"),
    sort_order: int("sort_order").notNull().default(0),
    created_at: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_wa_media_trigger_sort").on(
      table.auto_send_trigger,
      table.sort_order,
    ),
  ],
);

export const visitorAttributions = mysqlTable(
  "visitor_attributions",
  {
    id: int("id").autoincrement().primaryKey(),
    session_key: varchar("session_key", { length: 128 }),
    phone: varchar("phone", { length: 20 }),
    customer_name: varchar("customer_name", { length: 160 }),
    city: varchar("city", { length: 100 }),
    fbp: varchar("fbp", { length: 255 }),
    fbc: varchar("fbc", { length: 255 }),
    fbclid: varchar("fbclid", { length: 255 }),
    client_ip: varchar("client_ip", { length: 64 }),
    user_agent: text("user_agent"),
    source_url: varchar("source_url", { length: 500 }),
    last_event_name: varchar("last_event_name", { length: 40 }),
    created_at: timestamp("created_at").defaultNow().notNull(),
    updated_at: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("idx_visitor_attr_phone").on(table.phone, table.created_at),
    index("idx_visitor_attr_session").on(table.session_key),
    index("idx_visitor_attr_ip_time").on(table.client_ip, table.created_at),
  ],
);

export const FACEBOOK_COMMENT_STATUS_VALUES = [
  "replied",
  "skipped_self",
  "skipped_spam",
  "error",
] as const;

export type FacebookCommentStatus =
  (typeof FACEBOOK_COMMENT_STATUS_VALUES)[number];

export const facebookCommentLogs = mysqlTable(
  "facebook_comment_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    comment_id: varchar("comment_id", { length: 128 }).notNull(),
    post_id: varchar("post_id", { length: 128 }),
    parent_comment_id: varchar("parent_comment_id", { length: 128 }),
    commenter_id: varchar("commenter_id", { length: 128 }).notNull(),
    commenter_name: varchar("commenter_name", { length: 160 }),
    comment_text: text("comment_text").notNull(),
    public_reply_text: text("public_reply_text"),
    public_reply_id: varchar("public_reply_id", { length: 128 }),
    private_dm_sent: boolean("private_dm_sent").notNull().default(false),
    private_dm_text: text("private_dm_text"),
    status: varchar("status", { length: 32 })
      .$type<FacebookCommentStatus>()
      .notNull(),
    error_message: text("error_message"),
    created_at: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("facebook_comment_logs_comment_id_uidx").on(table.comment_id),
    index("facebook_comment_logs_created_idx").on(table.created_at),
  ],
);

export type ProductRow = typeof products.$inferSelect;
export type NewProductRow = typeof products.$inferInsert;
export type OrderRow = typeof orders.$inferSelect;
export type NewOrderRow = typeof orders.$inferInsert;
export type OrderStatusHistoryRow = typeof orderStatusHistory.$inferSelect;
export type AdminUserRow = typeof adminUsers.$inferSelect;
export type MetaEventOutboxRow = typeof metaEventOutbox.$inferSelect;
export type WhatsappConversationRow = typeof whatsappConversations.$inferSelect;
export type NewWhatsappConversationRow =
  typeof whatsappConversations.$inferInsert;
export type WhatsappMessageRow = typeof whatsappMessages.$inferSelect;
export type NewWhatsappMessageRow = typeof whatsappMessages.$inferInsert;
export type WhatsappMediaRow = typeof whatsappMediaLibrary.$inferSelect;
export type NewWhatsappMediaRow = typeof whatsappMediaLibrary.$inferInsert;
export type VisitorAttributionRow = typeof visitorAttributions.$inferSelect;
export type NewVisitorAttributionRow = typeof visitorAttributions.$inferInsert;
export type FacebookCommentLogRow = typeof facebookCommentLogs.$inferSelect;
export type NewFacebookCommentLogRow = typeof facebookCommentLogs.$inferInsert;
