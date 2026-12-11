import { and, asc, desc, eq, gte, isNull, like, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  CONVERSATION_CHANNEL_VALUES,
  orders,
  products,
  WHATSAPP_CONVERSATION_STATUS_VALUES,
  whatsappConversations,
  whatsappMessages,
  type ConversationChannel,
  type OrderStatus,
  type WhatsappConversationRow,
  type WhatsappConversationStatus,
  type WhatsappMediaRow,
  type WhatsappMessageDirection,
  type WhatsappMessageRow,
} from "@/db/schema";
import { getGeminiApiKey, getWhatsAppConfig } from "@/lib/env";
import type { CreateOrderResult, OrdersStore } from "@/lib/orders";
import {
  buildMissingOrderFieldsReply,
  extractOrderContactDetails,
  type ActiveProductSummary,
  type DetectedWhatsAppOrder,
  type ExtractedOrderFields,
  type TranscriptMessageItem,
} from "./ai-detector";
import {
  detectConsultativeFunnelReply,
  generateBanglaWhatsAppAutoReplyWithStatus,
  isFullProductCardIntent,
  sanitizeAiBrandOutput,
} from "./ai-reply";
import {
  EXACT_ORDER_CONFIRMED_REPLY,
  EXACT_PRODUCT_ORDER_CARD,
} from "./ayat-templates";
import {
  sendWhatsAppMediaMessage,
  sendWhatsAppTextMessage,
  type SendWhatsAppMediaParams,
  type SendWhatsAppResult,
} from "./client";
import { listWhatsAppMedia } from "./media";
import {
  buildMediaFollowUpBanglaReply,
  buildMediaOutboundMessageBody,
  detectMediaAutoSendIntent,
  doesTriggerMatchIntent,
  sanitizeMediaCaption,
} from "./media-utils";
import { withWhatsAppSchemaHealing } from "./schema-guard";
import {
  isAiAutoReplyEnabled,
  recordAiDiagnosticStatus,
} from "./settings";
import { extractInboundWhatsAppEvents } from "./webhook";

const HUMAN_TAKEOVER_WINDOW_MS = 30 * 60 * 1000;

export type WhatsappSenderType = "customer" | "human" | "ai";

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
  senderType?: WhatsappSenderType;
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
  hasRecentHumanReply?(conversationId: number, since: Date): Promise<boolean>;
  getOrderNumberById?(orderId: number): Promise<string | null>;
  updateConversationCustomerName?(
    conversationId: number,
    customerName: string,
  ): Promise<void>;
  listAutoSendMedia?(): Promise<WhatsappMediaRow[]>;
}

const drizzleWhatsAppStore: WhatsAppStore = {
  async upsertConversationFromInbound(input) {
    return withWhatsAppSchemaHealing(async () => {
      const existingRows = await db
        .select()
        .from(whatsappConversations)
        .where(eq(whatsappConversations.wa_phone, input.waPhone))
        .limit(1);

      const existing = existingRows[0];
      if (!existing) {
        try {
          const [insertRes] = await db.insert(whatsappConversations).values({
            channel: "whatsapp",
            wa_phone: input.waPhone,
            external_user_id: null,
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

      // Keep explicitly closed threads closed so Smart Human Takeover / AI pause persists.
      const nextStatus: WhatsappConversationStatus = current.status;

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
    });
  },

  async insertMessageIdempotent(input) {
    return withWhatsAppSchemaHealing(async () => {
      const existingRows = await db
        .select()
        .from(whatsappMessages)
        .where(eq(whatsappMessages.wa_message_id, input.waMessageId))
        .limit(1);

      if (existingRows[0]) {
        return { inserted: false, message: existingRows[0] };
      }

      const senderType: WhatsappSenderType =
        input.senderType ??
        (input.direction === "inbound" ? "customer" : "human");

      try {
        const [insertRes] = await db.insert(whatsappMessages).values({
          conversation_id: input.conversationId,
          wa_message_id: input.waMessageId,
          direction: input.direction,
          sender_type: senderType,
          body: input.body,
          created_at: input.createdAt,
        });

        if (input.direction === "outbound") {
          await db
            .update(whatsappConversations)
            .set({ last_message_at: input.createdAt })
            .where(eq(whatsappConversations.id, input.conversationId));
        }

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
        throw new Error(
          "Failed to resolve WhatsApp message after duplicate guard.",
        );
      }
      return { inserted: false, message: fallbackRows[0] };
    });
  },

  async getRecentMessages(conversationId, limit) {
    return withWhatsAppSchemaHealing(async () => {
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
    });
  },

  async listActiveProducts() {
    return db
      .select({
        slug: products.slug,
        name: products.name,
        subtitle: products.subtitle,
        offer_price: products.offer_price,
        regular_price: products.regular_price,
        delivery_charge: products.delivery_charge,
        warranty_text: products.warranty_text,
        delivery_time_text: products.delivery_time_text,
        max_qty: products.max_qty,
      })
      .from(products)
      .where(eq(products.is_active, true))
      .orderBy(asc(products.id));
  },

  async claimAutoOrderForConversation(conversationId, orderId, customerName) {
    return withWhatsAppSchemaHealing(async () => {
      const updatePayload: Partial<typeof whatsappConversations.$inferInsert> =
        {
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
    });
  },

  async hasRecentHumanReply(conversationId, since) {
    return withWhatsAppSchemaHealing(async () => {
      const rows = await db
        .select({ id: whatsappMessages.id })
        .from(whatsappMessages)
        .where(
          and(
            eq(whatsappMessages.conversation_id, conversationId),
            eq(whatsappMessages.direction, "outbound"),
            or(
              isNull(whatsappMessages.sender_type),
              ne(whatsappMessages.sender_type, "ai"),
            ),
            gte(whatsappMessages.created_at, since),
          ),
        )
        .limit(1);

      return rows.length > 0;
    });
  },

  async getOrderNumberById(orderId) {
    const rows = await db
      .select({ order_number: orders.order_number })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    return rows[0]?.order_number ?? null;
  },

  async updateConversationCustomerName(conversationId, customerName) {
    const trimmed = customerName.trim().slice(0, 160);
    if (trimmed.length < 2) return;
    await withWhatsAppSchemaHealing(async () => {
      await db
        .update(whatsappConversations)
        .set({ customer_name: trimmed })
        .where(eq(whatsappConversations.id, conversationId));
    });
  },

  async listAutoSendMedia() {
    return listWhatsAppMedia();
  },
};

export interface WebhookProcessResult {
  eventsProcessed: number;
  messagesInserted: number;
  duplicatesSkipped: number;
  autoOrdersCreated: CreateOrderResult[];
  dispatchedOutboxIds: number[];
  aiRepliesSent: string[];
  aiDiagnostic: string | null;
}

export interface ProcessWebhookDeps {
  store?: WhatsAppStore;
  ordersStore?: OrdersStore;
  geminiApiKey?: string;
  aiAutoReplyEnabled?: boolean;
  whatsappConfig?: { phoneNumberId: string; accessToken: string };
  extractOrderDetails?: (params: {
    messages: TranscriptMessageItem[];
    apiKey: string;
  }) => Promise<ExtractedOrderFields>;
  detectOrder?: (params: {
    messages: TranscriptMessageItem[];
    customerNameHint: string | null;
    waPhone: string;
    availableProducts: ActiveProductSummary[];
    apiKey: string;
  }) => Promise<DetectedWhatsAppOrder | null>;
  generateReply?: (params: {
    messages: TranscriptMessageItem[];
    customerNameHint: string | null;
    availableProducts: ActiveProductSummary[];
    existingOrderNumber: string | null;
    apiKey: string;
  }) => Promise<string | null>;
  sendWhatsAppReply?: (params: {
    to: string;
    body: string;
    phoneNumberId: string;
    accessToken: string;
  }) => Promise<SendWhatsAppResult>;
  sendWhatsAppMedia?: (
    params: SendWhatsAppMediaParams,
  ) => Promise<SendWhatsAppResult>;
  dispatchOutbox?: (outboxId: number) => Promise<boolean>;
  notifyTelegram?: (order: CreateOrderResult) => Promise<void>;
  recordDiagnostic?: (status: string) => Promise<void>;
  deferBackground?: (task: () => Promise<void>) => void;
}

export async function processWhatsAppWebhookPost(
  payload: unknown,
  deps: ProcessWebhookDeps = {},
): Promise<WebhookProcessResult> {
  const store = deps.store ?? drizzleWhatsAppStore;
  const geminiKey = (deps.geminiApiKey ?? getGeminiApiKey()).trim();
  const waCreds = deps.whatsappConfig ?? getWhatsAppConfig();
  const extractOrderDetailsFn =
    deps.extractOrderDetails ??
    ((params) => extractOrderContactDetails(params));
  const customGenerateReply = deps.generateReply;
  const sendReplyFn =
    deps.sendWhatsAppReply ??
    ((params) => sendWhatsAppTextMessage(params));
  const sendMediaFn =
    deps.sendWhatsAppMedia ??
    ((params) => sendWhatsAppMediaMessage(params));
  const recordDiagnosticFn =
    deps.recordDiagnostic ??
    (deps.store ? async () => undefined : recordAiDiagnosticStatus);

  const events = extractInboundWhatsAppEvents(payload);
  let messagesInserted = 0;
  let duplicatesSkipped = 0;
  const autoOrdersCreated: CreateOrderResult[] = [];
  const dispatchedOutboxIds: number[] = [];
  const aiRepliesSent: string[] = [];
  let aiDiagnostic: string | null = null;

  if (events.length === 0) {
    return {
      eventsProcessed: 0,
      messagesInserted: 0,
      duplicatesSkipped: 0,
      autoOrdersCreated,
      dispatchedOutboxIds,
      aiRepliesSent,
      aiDiagnostic,
    };
  }

  const aiAutoReplyEnabled =
    deps.aiAutoReplyEnabled ?? (await isAiAutoReplyEnabled());

  const setDiagnostic = async (status: string) => {
    aiDiagnostic = status;
    await recordDiagnosticFn(status).catch(() => undefined);
  };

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
      senderType: "customer",
      body: event.body,
      createdAt: event.receivedAt,
    });

    if (!msgResult.inserted) {
      duplicatesSkipped += 1;
      continue;
    }

    messagesInserted += 1;

    if (!geminiKey) {
      await setDiagnostic("GEMINI_API_KEY missing");
      continue;
    }

    const thirtyMinutesAgo = new Date(Date.now() - HUMAN_TAKEOVER_WINDOW_MS);
    const hasRecentHuman = store.hasRecentHumanReply
      ? await store.hasRecentHumanReply(conversation.id, thirtyMinutesAgo)
      : false;
    const humanTakeoverActive =
      conversation.status === "closed" || hasRecentHuman;
    const canAutoReply = aiAutoReplyEnabled && !humanTakeoverActive;

    if (!canAutoReply) {
      if (!aiAutoReplyEnabled) {
        await setDiagnostic("AI Auto-Reply is OFF");
      } else if (conversation.status === "closed") {
        await setDiagnostic("Skipped: Chat closed");
      } else if (hasRecentHuman) {
        await setDiagnostic("Skipped: Human takeover active (30m pause)");
      }
      continue;
    }

    const [recentMessages, activeProducts] = await Promise.all([
      store.getRecentMessages(conversation.id, 20),
      store.listActiveProducts(),
    ]);

    const alreadyConfirmedInChat = recentMessages.some(
      (msg) =>
        msg.direction === "outbound" &&
        msg.body.includes(EXACT_ORDER_CONFIRMED_REPLY),
    );

    let replyTextToSend: string | null = null;
    let winningModel = "ai-reply";

    // Manual Order Workflow: extract Name, Phone (01/০১), and Full Address without creating DB orders automatically.
    if (!alreadyConfirmedInChat && conversation.auto_order_id === null) {
      const extracted = await extractOrderDetailsFn({
        messages: recentMessages,
        apiKey: geminiKey,
      });

      if (extracted.allThreePresent && extracted.customerName) {
        if (store.updateConversationCustomerName) {
          await store.updateConversationCustomerName(
            conversation.id,
            extracted.customerName,
          );
        }
        replyTextToSend = EXACT_ORDER_CONFIRMED_REPLY;
        winningModel = extracted.model ?? "manual-order-confirm";
      } else if (
        extracted.missingFields.length > 0 &&
        extracted.missingFields.length < 3
      ) {
        replyTextToSend = buildMissingOrderFieldsReply(extracted.missingFields);
        winningModel = extracted.model ?? "order-field-prompt";
      }
    }

    if (!replyTextToSend && !alreadyConfirmedInChat) {
      const mediaIntent = detectMediaAutoSendIntent(event.body);
      if (
        mediaIntent !== "none" &&
        store.listAutoSendMedia &&
        waCreds.phoneNumberId &&
        waCreds.accessToken
      ) {
        try {
          const vaultItems = await store.listAutoSendMedia();
          const matchedMedia = vaultItems.filter(
            (item) =>
              doesTriggerMatchIntent(item.auto_send_trigger, mediaIntent) &&
              (Boolean(item.meta_media_id) || Boolean(item.source_url)),
          );

          const sentMediaTypes: Array<"image" | "video"> = [];
          for (const item of matchedMedia) {
            const cleanCaption = sanitizeMediaCaption(item.caption);
            const sendMediaRes = await sendMediaFn({
              to: conversation.wa_phone,
              mediaType: item.media_type,
              metaMediaId: item.meta_media_id,
              sourceUrl: item.source_url,
              caption: cleanCaption,
              phoneNumberId: waCreds.phoneNumberId,
              accessToken: waCreds.accessToken,
            });
            if (sendMediaRes.ok) {
              sentMediaTypes.push(item.media_type);
              await store.insertMessageIdempotent({
                conversationId: conversation.id,
                waMessageId: sendMediaRes.waMessageId,
                direction: "outbound",
                senderType: "ai",
                body: buildMediaOutboundMessageBody(
                  item.media_type,
                  item.title,
                  cleanCaption,
                ),
                createdAt: new Date(),
              });
            }
          }

          if (sentMediaTypes.length > 0) {
            replyTextToSend = buildMediaFollowUpBanglaReply(sentMediaTypes);
            winningModel = "auto-media-vault";
          }
        } catch (mediaErr) {
          console.warn(
            "[whatsapp-ai-media] Auto-send media check failed:",
            mediaErr instanceof Error ? mediaErr.message : String(mediaErr),
          );
        }
      }
    }

    if (!replyTextToSend) {
      const existingOrderNumber =
        conversation.auto_order_id && store.getOrderNumberById
          ? await store.getOrderNumberById(conversation.auto_order_id)
          : null;

      const stage3AlreadyShown = recentMessages.some(
        (m) =>
          m.direction === "outbound" &&
          (/AYAT Premium Hearing Aid সম্পর্কে জানাতে চাই/.test(m.body) ||
            /আপনি কি পণ্যটি সম্পর্কে আরও কিছু জানতে চান/.test(m.body)),
      );

      const funnelMatch = !alreadyConfirmedInChat
        ? detectConsultativeFunnelReply(
            recentMessages,
            event.body,
            existingOrderNumber,
          )
        : null;

      if (funnelMatch) {
        replyTextToSend = funnelMatch.reply;
        winningModel = funnelMatch.stage;
      } else if (
        !customGenerateReply &&
        !alreadyConfirmedInChat &&
        !stage3AlreadyShown &&
        isFullProductCardIntent(event.body)
      ) {
        replyTextToSend = EXACT_PRODUCT_ORDER_CARD;
        winningModel = "ayat-product-card";
      } else {
        if (customGenerateReply) {
          const text = await customGenerateReply({
            messages: recentMessages,
            customerNameHint: conversation.customer_name,
            availableProducts: activeProducts,
            existingOrderNumber,
            apiKey: geminiKey,
          });
          if (!text || !text.trim()) {
            await setDiagnostic("Gemini returned empty text");
            continue;
          }
          replyTextToSend = sanitizeAiBrandOutput(text);
          winningModel = "custom";
        } else {
          const genRes = await generateBanglaWhatsAppAutoReplyWithStatus({
            messages: recentMessages,
            customerNameHint: conversation.customer_name,
            availableProducts: activeProducts,
            existingOrderNumber,
            apiKey: geminiKey,
          });
          if (!genRes.ok) {
            await setDiagnostic(genRes.error);
            console.warn(
              `[whatsapp-ai-reply] Generation failed for ${conversation.wa_phone}: ${genRes.error}`,
            );
            continue;
          }
          replyTextToSend = genRes.text;
          winningModel = genRes.model;
        }
      }
    }

    if (replyTextToSend && replyTextToSend.trim().length > 0) {
      try {
        const sendRes = await sendReplyFn({
          to: conversation.wa_phone,
          body: replyTextToSend,
          phoneNumberId: waCreds.phoneNumberId,
          accessToken: waCreds.accessToken,
        });

        if (sendRes.ok) {
          await store.insertMessageIdempotent({
            conversationId: conversation.id,
            waMessageId: sendRes.waMessageId,
            direction: "outbound",
            senderType: "ai",
            body: replyTextToSend,
            createdAt: new Date(),
          });
          aiRepliesSent.push(replyTextToSend);
          const tsLabel = new Date().toISOString();
          await setDiagnostic(`OK via ${winningModel} (${tsLabel})`);
        } else {
          await setDiagnostic(sendRes.error);
          console.warn(
            `[whatsapp-ai-reply] WhatsApp send skipped/failed for ${conversation.wa_phone}: ${sendRes.error}`,
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed sending AI reply";
        await setDiagnostic(`WhatsApp send error: ${msg}`);
        console.error("[whatsapp-ai-reply] Failed sending AI reply:", err);
      }
    }
  }

  return {
    eventsProcessed: events.length,
    messagesInserted,
    duplicatesSkipped,
    autoOrdersCreated,
    dispatchedOutboxIds,
    aiRepliesSent,
    aiDiagnostic,
  };
}

export interface InboxConversationSummary {
  id: number;
  channel: ConversationChannel;
  wa_phone: string;
  external_user_id: string | null;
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
  human_takeover_active: boolean;
}

export interface InboxMessageItem {
  id: number;
  conversation_id: number;
  wa_message_id: string;
  direction: WhatsappMessageDirection;
  sender_type: string | null;
  body: string;
  created_at: string;
}

export interface InboxConversationDetail {
  conversation: InboxConversationSummary;
  messages: InboxMessageItem[];
}

export async function listInboxConversations(params?: {
  status?: string;
  channel?: string;
  q?: string;
  limit?: number;
}): Promise<InboxConversationSummary[]> {
  return withWhatsAppSchemaHealing(async () => {
    const conditions = [];
    const normalizedStatus = params?.status?.trim().toLowerCase();
    const normalizedChannel = params?.channel?.trim().toLowerCase();

    if (
      normalizedChannel &&
      normalizedChannel !== "all" &&
      (CONVERSATION_CHANNEL_VALUES as readonly string[]).includes(
        normalizedChannel,
      )
    ) {
      conditions.push(
        eq(
          whatsappConversations.channel,
          normalizedChannel as ConversationChannel,
        ),
      );
    }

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
          like(whatsappConversations.external_user_id, pattern),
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
        channel: whatsappConversations.channel,
        wa_phone: whatsappConversations.wa_phone,
        external_user_id: whatsappConversations.external_user_id,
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

    const thirtyMinutesAgo = new Date(Date.now() - HUMAN_TAKEOVER_WINDOW_MS);
    const recentHumanRows = await db
      .selectDistinct({ conversation_id: whatsappMessages.conversation_id })
      .from(whatsappMessages)
      .where(
        and(
          sql`${whatsappMessages.conversation_id} IN (${sql.join(
            convIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
          eq(whatsappMessages.direction, "outbound"),
          or(
            isNull(whatsappMessages.sender_type),
            ne(whatsappMessages.sender_type, "ai"),
          ),
          gte(whatsappMessages.created_at, thirtyMinutesAgo),
        ),
      );
    const recentHumanSet = new Set(
      recentHumanRows.map((r) => r.conversation_id),
    );

    return convRows.map((row) => {
      const stats = latestMap.get(row.id);
      return {
        id: row.id,
        channel: (row.channel as ConversationChannel) ?? "whatsapp",
        wa_phone: row.wa_phone,
        external_user_id: row.external_user_id ?? null,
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
        human_takeover_active:
          row.status === "closed" || recentHumanSet.has(row.id),
      };
    });
  });
}

export async function getInboxConversationDetail(
  conversationId: number,
): Promise<InboxConversationDetail | null> {
  return withWhatsAppSchemaHealing(async () => {
    const convRows = await db
      .select({
        id: whatsappConversations.id,
        channel: whatsappConversations.channel,
        wa_phone: whatsappConversations.wa_phone,
        external_user_id: whatsappConversations.external_user_id,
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
    const cutoffMs = Date.now() - HUMAN_TAKEOVER_WINDOW_MS;
    const hasRecentHuman = msgs.some(
      (m) =>
        m.direction === "outbound" &&
        m.sender_type !== "ai" &&
        m.created_at.getTime() >= cutoffMs,
    );

    return {
      conversation: {
        id: conv.id,
        channel: (conv.channel as ConversationChannel) ?? "whatsapp",
        wa_phone: conv.wa_phone,
        external_user_id: conv.external_user_id ?? null,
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
        human_takeover_active: conv.status === "closed" || hasRecentHuman,
      },
      messages: msgs.map((m) => ({
        id: m.id,
        conversation_id: m.conversation_id,
        wa_message_id: m.wa_message_id,
        direction: m.direction,
        sender_type: m.sender_type ?? null,
        body: m.body,
        created_at: m.created_at.toISOString(),
      })),
    };
  });
}

export async function recordOutboundWhatsAppMessage(params: {
  conversationId: number;
  waMessageId: string;
  body: string;
  senderType?: "human" | "ai";
}): Promise<InboxMessageItem> {
  return withWhatsAppSchemaHealing(async () => {
    const now = new Date();
    const senderType = params.senderType ?? "human";
    const [res] = await db.insert(whatsappMessages).values({
      conversation_id: params.conversationId,
      wa_message_id: params.waMessageId,
      direction: "outbound",
      sender_type: senderType,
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
      sender_type: senderType,
      body: params.body,
      created_at: now.toISOString(),
    };
  });
}

export async function updateWhatsAppConversation(
  conversationId: number,
  updates: {
    status?: WhatsappConversationStatus;
    auto_order_id?: number | null;
    customer_name?: string | null;
  },
): Promise<boolean> {
  return withWhatsAppSchemaHealing(async () => {
    const [res] = await db
      .update(whatsappConversations)
      .set(updates)
      .where(eq(whatsappConversations.id, conversationId));
    return res.affectedRows > 0;
  });
}
