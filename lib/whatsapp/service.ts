import { and, asc, desc, eq, isNull, like, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  orders,
  products,
  WHATSAPP_CONVERSATION_STATUS_VALUES,
  whatsappConversations,
  whatsappMessages,
  type OrderStatus,
  type WhatsappConversationRow,
  type WhatsappConversationStatus,
  type WhatsappMessageDirection,
  type WhatsappMessageRow,
} from "@/db/schema";
import { getGeminiApiKey } from "@/lib/env";
import { dispatchMetaOutboxById } from "@/lib/meta/capi";
import { sendNewOrderTelegramAlert } from "@/lib/notifications/telegram";
import {
  createAdminOrder,
  type CreateOrderResult,
  type OrdersStore,
} from "@/lib/orders";
import {
  detectConfirmedWhatsAppOrder,
  type ActiveProductSummary,
  type DetectedWhatsAppOrder,
  type TranscriptMessageItem,
} from "./ai-detector";
import { extractInboundWhatsAppEvents } from "./webhook";

function isMysqlDuplicateError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as {
    code?: unknown;
    errno?: unknown;
    cause?: { code?: unknown; errno?: unknown };
  };
  return (
    record.code === "ER_DUP_ENTRY" ||
    record.errno === 1062 ||
    record.cause?.code === "ER_DUP_ENTRY" ||
    record.cause?.errno === 1062
  );
}

export interface UpsertInboundConversationInput {
  waPhone: string;
  customerName: string | null;
  ctwaClid: string | null;
  adId: string | null;
  headline: string | null;
  lastMessageAt: Date;
}

export interface InsertMessageInput {
  conversationId: number;
  waMessageId: string;
  direction: WhatsappMessageDirection;
  body: string;
  createdAt: Date;
}

export interface WhatsAppStore {
  upsertConversationFromInbound(
    input: UpsertInboundConversationInput,
  ): Promise<WhatsappConversationRow>;
  insertMessageIdempotent(
    input: InsertMessageInput,
  ): Promise<{ inserted: boolean; message: WhatsappMessageRow }>;
  getRecentMessages(
    conversationId: number,
    limit: number,
  ): Promise<TranscriptMessageItem[]>;
  listActiveProducts(): Promise<ActiveProductSummary[]>;
  claimAutoOrderForConversation(
    conversationId: number,
    orderId: number,
    customerName?: string | null,
  ): Promise<boolean>;
}

const drizzleWhatsAppStore: WhatsAppStore = {
  async upsertConversationFromInbound(input) {
    const existingRows = await db
      .select()
      .from(whatsappConversations)
      .where(eq(whatsappConversations.wa_phone, input.waPhone))
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      try {
        const [insertRes] = await db.insert(whatsappConversations).values({
          wa_phone: input.waPhone,
          customer_name: input.customerName,
          ctwa_clid: input.ctwaClid,
          ad_id: input.adId,
          headline: input.headline,
          last_message_at: input.lastMessageAt,
          status: "open",
        });

        const insertedId = Number(insertRes.insertId);
        const createdRows = await db
          .select()
          .from(whatsappConversations)
          .where(eq(whatsappConversations.id, insertedId))
          .limit(1);
        if (createdRows[0]) {
          return createdRows[0];
        }
      } catch (error) {
        if (!isMysqlDuplicateError(error)) {
          throw error;
        }
      }
    }

    const currentRows = await db
      .select()
      .from(whatsappConversations)
      .where(eq(whatsappConversations.wa_phone, input.waPhone))
      .limit(1);
    const current = currentRows[0];
    if (!current) {
      throw new Error("Failed to resolve WhatsApp conversation after upsert.");
    }

    const nextStatus: WhatsappConversationStatus =
      current.status === "closed" ? "open" : current.status;

    await db
      .update(whatsappConversations)
      .set({
        customer_name: input.customerName || current.customer_name,
        ctwa_clid: input.ctwaClid || current.ctwa_clid,
        ad_id: input.adId || current.ad_id,
        headline: input.headline || current.headline,
        last_message_at: input.lastMessageAt,
        status: nextStatus,
      })
      .where(eq(whatsappConversations.id, current.id));

    const updatedRows = await db
      .select()
      .from(whatsappConversations)
      .where(eq(whatsappConversations.id, current.id))
      .limit(1);
    return updatedRows[0] ?? current;
  },

  async insertMessageIdempotent(input) {
    const existingRows = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.wa_message_id, input.waMessageId))
      .limit(1);

    if (existingRows[0]) {
      return { inserted: false, message: existingRows[0] };
    }

    try {
      const [insertRes] = await db.insert(whatsappMessages).values({
        conversation_id: input.conversationId,
        wa_message_id: input.waMessageId,
        direction: input.direction,
        body: input.body,
        created_at: input.createdAt,
      });

      const createdId = Number(insertRes.insertId);
      const createdRows = await db
        .select()
        .from(whatsappMessages)
        .where(eq(whatsappMessages.id, createdId))
        .limit(1);

      if (createdRows[0]) {
        return { inserted: true, message: createdRows[0] };
      }
    } catch (error) {
      if (!isMysqlDuplicateError(error)) {
        throw error;
      }
    }

    const fallbackRows = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.wa_message_id, input.waMessageId))
      .limit(1);
    if (!fallbackRows[0]) {
      throw new Error("Failed to resolve WhatsApp message after duplicate guard.");
    }
    return { inserted: false, message: fallbackRows[0] };
  },

  async getRecentMessages(conversationId, limit) {
    const rows = await db
      .select({
        direction: whatsappMessages.direction,
        body: whatsappMessages.body,
        createdAt: whatsappMessages.created_at,
      })
      .from(whatsappMessages)
      .where(eq(whatsappMessages.conversation_id, conversationId))
      .orderBy(desc(whatsappMessages.id))
      .limit(limit);

    return rows.reverse();
  },

  async listActiveProducts() {
    return db
      .select({
        slug: products.slug,
        name: products.name,
        offer_price: products.offer_price,
        max_qty: products.max_qty,
      })
      .from(products)
      .where(eq(products.is_active, true))
      .orderBy(asc(products.id));
  },

  async claimAutoOrderForConversation(conversationId, orderId, customerName) {
    const updatePayload: Partial<typeof whatsappConversations.$inferInsert> = {
      auto_order_id: orderId,
      status: "ordered",
    };
    if (customerName && customerName.trim().length >= 2) {
      updatePayload.customer_name = customerName.trim();
    }

    const [res] = await db
      .update(whatsappConversations)
      .set(updatePayload)
      .where(
        and(
          eq(whatsappConversations.id, conversationId),
          isNull(whatsappConversations.auto_order_id),
        ),
      );

    return res.affectedRows > 0;
  },
};

export interface WebhookProcessResult {
  eventsProcessed: number;
  messagesInserted: number;
  duplicatesSkipped: number;
  autoOrdersCreated: CreateOrderResult[];
  dispatchedOutboxIds: number[];
}

export interface ProcessWebhookDeps {
  store?: WhatsAppStore;
  ordersStore?: OrdersStore;
  geminiApiKey?: string;
  detectOrder?: (params: {
    messages: TranscriptMessageItem[];
    customerNameHint: string | null;
    waPhone: string;
    availableProducts: ActiveProductSummary[];
    apiKey: string;
  }) => Promise<DetectedWhatsAppOrder | null>;
  dispatchOutbox?: (outboxId: number) => Promise<boolean>;
  notifyTelegram?: (order: CreateOrderResult) => Promise<void>;
  deferBackground?: (task: () => Promise<void>) => void;
}

export async function processWhatsAppWebhookPost(
  payload: unknown,
  deps: ProcessWebhookDeps = {},
): Promise<WebhookProcessResult> {
  const store = deps.store ?? drizzleWhatsAppStore;
  const geminiKey = deps.geminiApiKey ?? getGeminiApiKey();
  const detector =
    deps.detectOrder ??
    ((params) => detectConfirmedWhatsAppOrder(params));
  const dispatchFn =
    deps.dispatchOutbox ?? ((outboxId) => dispatchMetaOutboxById(outboxId));
  const notifyFn =
    deps.notifyTelegram ??
    ((order) =>
      sendNewOrderTelegramAlert({
        orderNumber: order.orderNumber,
        productName: order.productName,
        quantity: order.quantity,
        totalAmount: order.totalAmount,
        customerName: order.customerName,
        phone: order.phone,
        fullAddress: order.fullAddress,
      }));

  const events = extractInboundWhatsAppEvents(payload);
  let messagesInserted = 0;
  let duplicatesSkipped = 0;
  const autoOrdersCreated: CreateOrderResult[] = [];
  const dispatchedOutboxIds: number[] = [];

  for (const event of events) {
    const conversation = await store.upsertConversationFromInbound({
      waPhone: event.waPhone,
      customerName: event.customerName,
      ctwaClid: event.ctwaClid,
      adId: event.adId,
      headline: event.headline,
      lastMessageAt: event.receivedAt,
    });

    const msgResult = await store.insertMessageIdempotent({
      conversationId: conversation.id,
      waMessageId: event.waMessageId,
      direction: "inbound",
      body: event.body,
      createdAt: event.receivedAt,
    });

    if (!msgResult.inserted) {
      duplicatesSkipped += 1;
      continue;
    }

    messagesInserted += 1;

    if (conversation.auto_order_id !== null || !geminiKey) {
      continue;
    }

    const [recentMessages, activeProducts] = await Promise.all([
      store.getRecentMessages(conversation.id, 20),
      store.listActiveProducts(),
    ]);

    const detected = await detector({
      messages: recentMessages,
      customerNameHint: conversation.customer_name,
      waPhone: conversation.wa_phone,
      availableProducts: activeProducts,
      apiKey: geminiKey,
    });

    if (!detected) {
      continue;
    }

    const createdOrder = await createAdminOrder(
      {
        product_slug: detected.productSlug,
        customer_name: detected.customerName,
        phone: detected.phone,
        full_address: detected.fullAddress,
        district: "",
        upazila: "",
        quantity: detected.quantity,
        discount_amount: 0,
        note: detected.note ?? "Auto-detected via WhatsApp Cloud API AI detector",
        order_source: "whatsapp",
        status: "placed",
        ctwa_clid: conversation.ctwa_clid,
        fbclid: null,
        fbc: null,
        fbp: null,
        campaign_id: null,
        adset_id: null,
        ad_id: conversation.ad_id,
        utm_source: conversation.ctwa_clid ? "meta_ctwa" : "whatsapp",
        utm_medium: "whatsapp",
      },
      {
        adminId: null,
        idempotencyKey: `wa_auto_${conversation.id}`,
        historyNote: "Auto-created from confirmed WhatsApp chat via Gemini AI",
      },
      deps.ordersStore,
    );

    if (createdOrder.deduplicated) {
      continue;
    }

    await store.claimAutoOrderForConversation(
      conversation.id,
      createdOrder.orderId,
      detected.customerName,
    );

    autoOrdersCreated.push(createdOrder);

    if (createdOrder.outboxId !== null) {
      dispatchedOutboxIds.push(createdOrder.outboxId);
      const outboxId = createdOrder.outboxId;
      const runBg = async () => {
        await Promise.allSettled([
          dispatchFn(outboxId),
          notifyFn(createdOrder),
        ]);
      };
      if (deps.deferBackground) {
        deps.deferBackground(runBg);
      } else {
        await runBg();
      }
    }
  }

  return {
    eventsProcessed: events.length,
    messagesInserted,
    duplicatesSkipped,
    autoOrdersCreated,
    dispatchedOutboxIds,
  };
}

export interface InboxConversationSummary {
  id: number;
  wa_phone: string;
  customer_name: string | null;
  ctwa_clid: string | null;
  ad_id: string | null;
  headline: string | null;
  last_message_at: string;
  auto_order_id: number | null;
  auto_order_number: string | null;
  auto_order_status: OrderStatus | null;
  status: WhatsappConversationStatus;
  created_at: string;
  last_message_body: string | null;
  last_message_direction: WhatsappMessageDirection | null;
  message_count: number;
}

export interface InboxMessageItem {
  id: number;
  conversation_id: number;
  wa_message_id: string;
  direction: WhatsappMessageDirection;
  body: string;
  created_at: string;
}

export interface InboxConversationDetail {
  conversation: InboxConversationSummary;
  messages: InboxMessageItem[];
}

export async function listInboxConversations(params?: {
  status?: string;
  q?: string;
  limit?: number;
}): Promise<InboxConversationSummary[]> {
  const conditions = [];
  const normalizedStatus = params?.status?.trim().toLowerCase();

  if (
    normalizedStatus &&
    normalizedStatus !== "all" &&
    (WHATSAPP_CONVERSATION_STATUS_VALUES as readonly string[]).includes(
      normalizedStatus,
    )
  ) {
    conditions.push(
      eq(
        whatsappConversations.status,
        normalizedStatus as WhatsappConversationStatus,
      ),
    );
  }

  const q = params?.q?.trim();
  if (q) {
    const pattern = `%${q}%`;
    conditions.push(
      or(
        like(whatsappConversations.wa_phone, pattern),
        like(whatsappConversations.customer_name, pattern),
        like(whatsappConversations.ad_id, pattern),
        like(whatsappConversations.headline, pattern),
      ),
    );
  }

  const limit = Math.min(Math.max(params?.limit ?? 100, 1), 250);

  const convRows = await db
    .select({
      id: whatsappConversations.id,
      wa_phone: whatsappConversations.wa_phone,
      customer_name: whatsappConversations.customer_name,
      ctwa_clid: whatsappConversations.ctwa_clid,
      ad_id: whatsappConversations.ad_id,
      headline: whatsappConversations.headline,
      last_message_at: whatsappConversations.last_message_at,
      auto_order_id: whatsappConversations.auto_order_id,
      auto_order_number: orders.order_number,
      auto_order_status: orders.status,
      status: whatsappConversations.status,
      created_at: whatsappConversations.created_at,
    })
    .from(whatsappConversations)
    .leftJoin(orders, eq(whatsappConversations.auto_order_id, orders.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(whatsappConversations.last_message_at))
    .limit(limit);

  if (convRows.length === 0) {
    return [];
  }

  const latestMap = new Map<
    number,
    { body: string; direction: WhatsappMessageDirection; count: number }
  >();

  const convIds = convRows.map((c) => c.id);
  const countRows = await db
    .select({
      conversation_id: whatsappMessages.conversation_id,
      total: sql<number>`count(*)`,
      max_id: sql<number>`max(${whatsappMessages.id})`,
    })
    .from(whatsappMessages)
    .where(
      sql`${whatsappMessages.conversation_id} IN (${sql.join(
        convIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .groupBy(whatsappMessages.conversation_id);

  const maxIds = countRows
    .map((r) => Number(r.max_id))
    .filter((id) => Number.isFinite(id) && id > 0);

  const latestMsgs =
    maxIds.length > 0
      ? await db
          .select({
            id: whatsappMessages.id,
            conversation_id: whatsappMessages.conversation_id,
            body: whatsappMessages.body,
            direction: whatsappMessages.direction,
          })
          .from(whatsappMessages)
          .where(
            sql`${whatsappMessages.id} IN (${sql.join(
              maxIds.map((id) => sql`${id}`),
              sql`, `,
            )})`,
          )
      : [];

  const msgById = new Map(latestMsgs.map((m) => [m.id, m]));
  for (const row of countRows) {
    const latest = msgById.get(Number(row.max_id));
    latestMap.set(row.conversation_id, {
      body: latest?.body ?? "",
      direction: latest?.direction ?? "inbound",
      count: Number(row.total ?? 0),
    });
  }

  return convRows.map((row) => {
    const stats = latestMap.get(row.id);
    return {
      id: row.id,
      wa_phone: row.wa_phone,
      customer_name: row.customer_name,
      ctwa_clid: row.ctwa_clid,
      ad_id: row.ad_id,
      headline: row.headline,
      last_message_at: row.last_message_at.toISOString(),
      auto_order_id: row.auto_order_id,
      auto_order_number: row.auto_order_number ?? null,
      auto_order_status: row.auto_order_status ?? null,
      status: row.status,
      created_at: row.created_at.toISOString(),
      last_message_body: stats?.body ?? null,
      last_message_direction: stats?.direction ?? null,
      message_count: stats?.count ?? 0,
    };
  });
}

export async function getInboxConversationDetail(
  conversationId: number,
): Promise<InboxConversationDetail | null> {
  const convRows = await db
    .select({
      id: whatsappConversations.id,
      wa_phone: whatsappConversations.wa_phone,
      customer_name: whatsappConversations.customer_name,
      ctwa_clid: whatsappConversations.ctwa_clid,
      ad_id: whatsappConversations.ad_id,
      headline: whatsappConversations.headline,
      last_message_at: whatsappConversations.last_message_at,
      auto_order_id: whatsappConversations.auto_order_id,
      auto_order_number: orders.order_number,
      auto_order_status: orders.status,
      status: whatsappConversations.status,
      created_at: whatsappConversations.created_at,
    })
    .from(whatsappConversations)
    .leftJoin(orders, eq(whatsappConversations.auto_order_id, orders.id))
    .where(eq(whatsappConversations.id, conversationId))
    .limit(1);

  const conv = convRows[0];
  if (!conv) return null;

  const msgs = await db
    .select()
    .from(whatsappMessages)
    .where(eq(whatsappMessages.conversation_id, conversationId))
    .orderBy(asc(whatsappMessages.id));

  const lastMsg = msgs[msgs.length - 1];

  return {
    conversation: {
      id: conv.id,
      wa_phone: conv.wa_phone,
      customer_name: conv.customer_name,
      ctwa_clid: conv.ctwa_clid,
      ad_id: conv.ad_id,
      headline: conv.headline,
      last_message_at: conv.last_message_at.toISOString(),
      auto_order_id: conv.auto_order_id,
      auto_order_number: conv.auto_order_number ?? null,
      auto_order_status: conv.auto_order_status ?? null,
      status: conv.status,
      created_at: conv.created_at.toISOString(),
      last_message_body: lastMsg?.body ?? null,
      last_message_direction: lastMsg?.direction ?? null,
      message_count: msgs.length,
    },
    messages: msgs.map((m) => ({
      id: m.id,
      conversation_id: m.conversation_id,
      wa_message_id: m.wa_message_id,
      direction: m.direction,
      body: m.body,
      created_at: m.created_at.toISOString(),
    })),
  };
}

export async function recordOutboundWhatsAppMessage(params: {
  conversationId: number;
  waMessageId: string;
  body: string;
}): Promise<InboxMessageItem> {
  const now = new Date();
  const [res] = await db.insert(whatsappMessages).values({
    conversation_id: params.conversationId,
    wa_message_id: params.waMessageId,
    direction: "outbound",
    body: params.body,
    created_at: now,
  });

  await db
    .update(whatsappConversations)
    .set({ last_message_at: now })
    .where(eq(whatsappConversations.id, params.conversationId));

  return {
    id: Number(res.insertId),
    conversation_id: params.conversationId,
    wa_message_id: params.waMessageId,
    direction: "outbound",
    body: params.body,
    created_at: now.toISOString(),
  };
}

export async function updateWhatsAppConversation(
  conversationId: number,
  updates: {
    status?: WhatsappConversationStatus;
    auto_order_id?: number | null;
    customer_name?: string | null;
  },
): Promise<boolean> {
  const [res] = await db
    .update(whatsappConversations)
    .set(updates)
    .where(eq(whatsappConversations.id, conversationId));
  return res.affectedRows > 0;
}
