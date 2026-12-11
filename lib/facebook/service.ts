import { and, desc, eq, gte, isNull, ne, or } from "drizzle-orm";
import { db } from "@/db";
import {
  facebookCommentLogs,
  products,
  whatsappConversations,
  whatsappMessages,
  type FacebookCommentLogRow,
  type FacebookCommentStatus,
  type WhatsappConversationRow,
  type WhatsappMediaRow,
  type WhatsappMessageRow,
} from "@/db/schema";
import { getGeminiApiKey, getWhatsAppConfig } from "@/lib/env";
import {
  buildMissingOrderFieldsReply,
  extractOrderContactDetails,
  type ActiveProductSummary,
  type ExtractedOrderFields,
  type TranscriptMessageItem,
} from "@/lib/whatsapp/ai-detector";
import {
  detectConsultativeFunnelReply,
  FUNNEL_STAGE_1_WELCOME,
  generateBanglaWhatsAppAutoReplyWithStatus,
  isFullProductCardIntent,
  OFFICIAL_BRAND_PRODUCT_NAME,
  sanitizeAiBrandOutput,
} from "@/lib/whatsapp/ai-reply";
import {
  EXACT_ORDER_CONFIRMED_REPLY,
  EXACT_PRODUCT_ORDER_CARD,
} from "@/lib/whatsapp/ayat-templates";
import { callGeminiWithFallback } from "@/lib/whatsapp/gemini-client";
import { listWhatsAppMedia } from "@/lib/whatsapp/media";
import {
  buildMediaFollowUpBanglaReply,
  buildMediaOutboundMessageBody,
  detectMediaAutoSendIntent,
  doesTriggerMatchIntent,
  sanitizeMediaCaption,
} from "@/lib/whatsapp/media-utils";
import { withWhatsAppSchemaHealing } from "@/lib/whatsapp/schema-guard";
import {
  recordAiDiagnosticStatus,
  type WhatsAppSenderTypeResolved,
} from "./helper-types";
import {
  fetchMessengerUserProfile,
  postFacebookCommentReply,
  sendFacebookPrivateReply,
  sendMessengerMediaMessage,
  sendMessengerTextMessage,
  type FacebookGraphSendResult,
} from "./client";
import {
  getFacebookRuntimeConfig,
  type FacebookRuntimeConfig,
} from "./settings";

const HUMAN_TAKEOVER_WINDOW_MS = 30 * 60 * 1000;
const DEFAULT_RAPID_DEBOUNCE_MS = 2500;
const latestMessengerInboundByConv = new Map<number, string>();

const SPAM_COMMENT_REGEX =
  /https?:\/\/|www\.|\.(?:com|net|org|xyz|tk|ml|ga|cf|info|top|bid)\b|t\.me\/|bit\.ly\/|casino|betting|1xbet|free\s*money|porn|xxx|sex\b/i;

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

export function isSpamFacebookComment(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return SPAM_COMMENT_REGEX.test(trimmed);
}

export interface FacebookCommentWebhookEvent {
  kind: "comment";
  commentId: string;
  postId: string | null;
  parentCommentId: string | null;
  commenterId: string;
  commenterName: string | null;
  commentText: string;
}

export interface FacebookMessengerWebhookEvent {
  kind: "messenger";
  psid: string;
  messageId: string;
  text: string;
  adId: string | null;
  headline: string | null;
  receivedAt: Date;
}

export interface FacebookStore {
  findCommentLogByCommentId(
    commentId: string,
  ): Promise<FacebookCommentLogRow | null>;
  insertCommentLog(input: {
    commentId: string;
    postId: string | null;
    parentCommentId: string | null;
    commenterId: string;
    commenterName: string | null;
    commentText: string;
    publicReplyText: string | null;
    publicReplyId: string | null;
    privateDmSent: boolean;
    privateDmText: string | null;
    status: FacebookCommentStatus;
    errorMessage: string | null;
  }): Promise<void>;
  upsertMessengerConversation(input: {
    psid: string;
    customerName: string | null;
    adId: string | null;
    headline: string | null;
    lastMessageAt: Date;
  }): Promise<WhatsappConversationRow>;
  insertMessageIdempotent(input: {
    conversationId: number;
    waMessageId: string;
    direction: "inbound" | "outbound";
    senderType: WhatsAppSenderTypeResolved;
    body: string;
    createdAt: Date;
  }): Promise<{ inserted: boolean; message: WhatsappMessageRow }>;
  getRecentMessages(
    conversationId: number,
    limit: number,
  ): Promise<TranscriptMessageItem[]>;
  listActiveProducts(): Promise<ActiveProductSummary[]>;
  hasRecentHumanReply(conversationId: number, since: Date): Promise<boolean>;
  updateConversationCustomerName(
    conversationId: number,
    customerName: string,
  ): Promise<void>;
  listAutoSendMedia(): Promise<WhatsappMediaRow[]>;
}

const drizzleFacebookStore: FacebookStore = {
  async findCommentLogByCommentId(commentId) {
    return withWhatsAppSchemaHealing(async () => {
      const [row] = await db
        .select()
        .from(facebookCommentLogs)
        .where(eq(facebookCommentLogs.comment_id, commentId))
        .limit(1);
      return row ?? null;
    });
  },

  async insertCommentLog(input) {
    return withWhatsAppSchemaHealing(async () => {
      try {
        await db.insert(facebookCommentLogs).values({
          comment_id: input.commentId,
          post_id: input.postId,
          parent_comment_id: input.parentCommentId,
          commenter_id: input.commenterId,
          commenter_name: input.commenterName,
          comment_text: input.commentText,
          public_reply_text: input.publicReplyText,
          public_reply_id: input.publicReplyId,
          private_dm_sent: input.privateDmSent,
          private_dm_text: input.privateDmText,
          status: input.status,
          error_message: input.errorMessage,
        });
      } catch (err) {
        if (!isMysqlDuplicateError(err)) throw err;
      }
    });
  },

  async upsertMessengerConversation(input) {
    return withWhatsAppSchemaHealing(async () => {
      const waKey = `fb:${input.psid}`;
      const [existing] = await db
        .select()
        .from(whatsappConversations)
        .where(eq(whatsappConversations.wa_phone, waKey))
        .limit(1);

      if (!existing) {
        try {
          const [insertRes] = await db.insert(whatsappConversations).values({
            channel: "messenger",
            wa_phone: waKey,
            external_user_id: input.psid,
            customer_name: input.customerName,
            ctwa_clid: null,
            ad_id: input.adId,
            headline: input.headline,
            last_message_at: input.lastMessageAt,
            status: "open",
          });
          const [created] = await db
            .select()
            .from(whatsappConversations)
            .where(eq(whatsappConversations.id, Number(insertRes.insertId)))
            .limit(1);
          if (created) return created;
        } catch (err) {
          if (!isMysqlDuplicateError(err)) throw err;
        }
      }

      const [refetched] = await db
        .select()
        .from(whatsappConversations)
        .where(eq(whatsappConversations.wa_phone, waKey))
        .limit(1);

      if (!refetched) {
        throw new Error("Failed to upsert Messenger conversation.");
      }

      const nextName =
        input.customerName && !refetched.customer_name
          ? input.customerName
          : refetched.customer_name;
      const nextAdId = refetched.ad_id || input.adId;
      const nextHeadline = refetched.headline || input.headline;

      await db
        .update(whatsappConversations)
        .set({
          channel: "messenger",
          external_user_id: input.psid,
          customer_name: nextName,
          ad_id: nextAdId,
          headline: nextHeadline,
          last_message_at: input.lastMessageAt,
          ...(refetched.status === "closed" ? { status: "open" as const } : {}),
        })
        .where(eq(whatsappConversations.id, refetched.id));

      return {
        ...refetched,
        channel: "messenger",
        external_user_id: input.psid,
        customer_name: nextName,
        ad_id: nextAdId,
        headline: nextHeadline,
        last_message_at: input.lastMessageAt,
      };
    });
  },

  async insertMessageIdempotent(input) {
    return withWhatsAppSchemaHealing(async () => {
      const [existing] = await db
        .select()
        .from(whatsappMessages)
        .where(eq(whatsappMessages.wa_message_id, input.waMessageId))
        .limit(1);

      if (existing) {
        return { inserted: false, message: existing };
      }

      try {
        const [res] = await db.insert(whatsappMessages).values({
          conversation_id: input.conversationId,
          wa_message_id: input.waMessageId,
          direction: input.direction,
          sender_type: input.senderType,
          body: input.body,
          created_at: input.createdAt,
        });

        const [created] = await db
          .select()
          .from(whatsappMessages)
          .where(eq(whatsappMessages.id, Number(res.insertId)))
          .limit(1);

        if (created) {
          return { inserted: true, message: created };
        }
      } catch (err) {
        if (!isMysqlDuplicateError(err)) throw err;
      }

      const [raced] = await db
        .select()
        .from(whatsappMessages)
        .where(eq(whatsappMessages.wa_message_id, input.waMessageId))
        .limit(1);
      if (!raced) throw new Error("Failed reading raced Messenger message.");
      return { inserted: false, message: raced };
    });
  },

  async getRecentMessages(conversationId, limit) {
    return withWhatsAppSchemaHealing(async () => {
      const rows = await db
        .select()
        .from(whatsappMessages)
        .where(eq(whatsappMessages.conversation_id, conversationId))
        .orderBy(desc(whatsappMessages.id))
        .limit(limit);

      return rows.reverse().map((r) => ({
        direction: r.direction,
        body: r.body,
        createdAt: r.created_at,
      }));
    });
  },

  async listActiveProducts() {
    const rows = await db
      .select()
      .from(products)
      .where(eq(products.is_active, true));
    return rows.map((p) => ({
      slug: p.slug,
      name: p.name,
      subtitle: p.subtitle,
      offer_price: p.offer_price,
      regular_price: p.regular_price,
      delivery_charge: p.delivery_charge,
      warranty_text: p.warranty_text,
      delivery_time_text: p.delivery_time_text,
      max_qty: p.max_qty,
    }));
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

export function extractFacebookWebhookEvents(payload: unknown): {
  comments: FacebookCommentWebhookEvent[];
  messages: FacebookMessengerWebhookEvent[];
} {
  const comments: FacebookCommentWebhookEvent[] = [];
  const messages: FacebookMessengerWebhookEvent[] = [];

  if (!payload || typeof payload !== "object") {
    return { comments, messages };
  }

  const root = payload as {
    object?: string;
    entry?: Array<{
      id?: string;
      changes?: Array<{
        field?: string;
        value?: {
          item?: string;
          verb?: string;
          comment_id?: string;
          post_id?: string;
          parent_id?: string;
          message?: string;
          from?: { id?: string; name?: string };
        };
      }>;
      messaging?: Array<{
        sender?: { id?: string };
        recipient?: { id?: string };
        timestamp?: number;
        referral?: {
          ad_id?: string;
          ads_context_data?: { ad_title?: string };
        };
        postback?: {
          title?: string;
          payload?: string;
          referral?: {
            ad_id?: string;
            ads_context_data?: { ad_title?: string };
          };
        };
        message?: {
          mid?: string;
          is_echo?: boolean;
          text?: string;
          attachments?: Array<{ type?: string }>;
          referral?: {
            ad_id?: string;
            ads_context_data?: { ad_title?: string };
          };
        };
      }>;
    }>;
  };

  if (root.object && root.object !== "page") {
    return { comments, messages };
  }

  for (const entry of root.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (
        change.field === "feed" &&
        change.value?.item === "comment" &&
        change.value?.verb === "add" &&
        change.value?.comment_id
      ) {
        comments.push({
          kind: "comment",
          commentId: change.value.comment_id.trim(),
          postId: change.value.post_id?.trim() ?? null,
          parentCommentId: change.value.parent_id?.trim() ?? null,
          commenterId: change.value.from?.id?.trim() ?? "",
          commenterName: change.value.from?.name?.trim() || null,
          commentText: (change.value.message ?? "").trim(),
        });
      }
    }

    for (const item of entry.messaging ?? []) {
      if (item.message?.is_echo) continue;
      const psid = item.sender?.id?.trim();
      if (!psid) continue;

      // Skip read/delivery receipts (neither message nor postback present)
      if (!item.message && !item.postback) continue;

      const textBody =
        item.message?.text?.trim() ||
        item.postback?.title?.trim() ||
        item.postback?.payload?.trim() ||
        (item.message?.attachments && item.message.attachments.length > 0
          ? `[Attachment: ${item.message.attachments[0]?.type ?? "media"}]`
          : "");

      if (!textBody) continue;

      const tsMs =
        typeof item.timestamp === "number" && item.timestamp > 0
          ? item.timestamp
          : Date.now();
      const messageId =
        item.message?.mid?.trim() || `fbm_${psid}_${tsMs}`;

      const adId =
        item.referral?.ad_id?.trim() ||
        item.postback?.referral?.ad_id?.trim() ||
        item.message?.referral?.ad_id?.trim() ||
        null;

      const headline =
        item.referral?.ads_context_data?.ad_title?.trim() ||
        item.postback?.referral?.ads_context_data?.ad_title?.trim() ||
        item.message?.referral?.ads_context_data?.ad_title?.trim() ||
        null;

      messages.push({
        kind: "messenger",
        psid,
        messageId,
        text: textBody,
        adId,
        headline,
        receivedAt: new Date(tsMs),
      });
    }
  }

  return { comments, messages };
}

const PRICE_OR_DETAIL_COMMENT_REGEX =
  /দাম|কত|টাকা|প্রাইস|price|অর্ডার|order|বিস্তারিত|ডিটেইলস|details|ডেলিভারি|delivery|গ্যারান্টি|guarantee|চার্জ|ব্যাটারি/i;

function buildFallbackCommentPublicReply(commentText: string): string {
  if (PRICE_OR_DETAIL_COMMENT_REGEX.test(commentText)) {
    return `${OFFICIAL_BRAND_PRODUCT_NAME}-এর অফার মূল্য ২,৪৯০ টাকা এবং সারা বাংলাদেশে ডেলিভারি সম্পূর্ণ ফ্রি। বিস্তারিত আপনার ইনবক্সে পাঠিয়ে দেওয়া হয়েছে, অনুগ্রহ করে চেক করুন। ❤️`;
  }
  return `মন্তব্য করার জন্য ধন্যবাদ! ❤️ আমাদের ${OFFICIAL_BRAND_PRODUCT_NAME} সম্পর্কে বিস্তারিত আপনার ইনবক্সে পাঠিয়ে দেওয়া হয়েছে, অনুগ্রহ করে চেক করুন।`;
}

export async function generateFacebookCommentPublicReply(params: {
  commentText: string;
  apiKey: string;
  fetchFn?: typeof fetch;
}): Promise<string> {
  const fallback = sanitizeAiBrandOutput(
    buildFallbackCommentPublicReply(params.commentText),
  );

  if (!params.apiKey.trim()) {
    return fallback;
  }

  const systemInstruction = [
    "You reply publicly to Facebook Page comments for AYAT Hearing Care.",
    "STRICT RULES:",
    "1. NEVER use ভাইয়া, ভাইয়া, ভাই, আপু, স্যার, or ম্যাডাম.",
    "2. NEVER use **double asterisks** or legacy supplier model codes.",
    "3. Keep reply warm, natural Bangla, strictly 1–2 short sentences.",
    `4. Always refer to the product ONLY as ${OFFICIAL_BRAND_PRODUCT_NAME}. Offer price is ২,৪৯০ টাকা with সারা বাংলাদেশে ফ্রি ডেলিভারি and ৩ মাসের Replacement Guarantee (never say Warranty).`,
    "5. Politely mention that full details have been sent to their Messenger inbox.",
  ].join("\n");

  const userPrompt = `Customer Facebook comment: "${params.commentText}"\nWrite ONLY the 1-2 sentence public Bangla reply:`;

  const aiRes = await callGeminiWithFallback({
    apiKey: params.apiKey,
    systemInstruction,
    gemmaPrompt: `${systemInstruction}\n\n${userPrompt}`,
    prompt: userPrompt,
    temperature: 0.3,
    maxOutputTokens: 200,
    thinkingBudget: 0,
    timeoutMs: 5_000,
    fetchFn: params.fetchFn,
  });

  if (!aiRes.ok || !aiRes.text.trim()) {
    return fallback;
  }

  return sanitizeAiBrandOutput(aiRes.text).slice(0, 450) || fallback;
}

export function buildCommentPrivateDmText(commentText: string): string {
  if (PRICE_OR_DETAIL_COMMENT_REGEX.test(commentText)) {
    return [
      `${OFFICIAL_BRAND_PRODUCT_NAME}-এর বিশেষ অফার মূল্য ২,৪৯০ টাকা, সারা বাংলাদেশে ডেলিভারি সম্পূর্ণ ফ্রি এবং ৩ মাসের Replacement Guarantee রয়েছে। ❤️`,
      "",
      "Hearing Aid-টি নিজের জন্য নাকি পরিবারের কারো জন্য নিতে চাচ্ছেন?",
    ].join("\n");
  }
  return FUNNEL_STAGE_1_WELCOME;
}

export interface ProcessFacebookWebhookDeps {
  store?: FacebookStore;
  config?: FacebookRuntimeConfig;
  geminiApiKey?: string;
  debounceMs?: number;
  extractOrderDetails?: (params: {
    messages: TranscriptMessageItem[];
    apiKey: string;
  }) => Promise<ExtractedOrderFields>;
  generateReply?: (params: {
    messages: TranscriptMessageItem[];
    customerNameHint: string | null;
    availableProducts: ActiveProductSummary[];
    existingOrderNumber: string | null;
    apiKey: string;
  }) => Promise<string | null>;
  generateCommentReply?: (params: {
    commentText: string;
    apiKey: string;
  }) => Promise<string>;
  postCommentReply?: (params: {
    commentId: string;
    message: string;
    pageAccessToken: string;
  }) => Promise<FacebookGraphSendResult>;
  sendPrivateDm?: (params: {
    pageId: string;
    commentId: string;
    text: string;
    pageAccessToken: string;
  }) => Promise<FacebookGraphSendResult>;
  sendMessengerText?: (params: {
    recipientPsid: string;
    text: string;
    pageAccessToken: string;
  }) => Promise<FacebookGraphSendResult>;
  sendMessengerMedia?: (params: {
    recipientPsid: string;
    mediaType: "image" | "video";
    sourceUrl?: string | null;
    metaMediaId?: string | null;
    whatsappAccessToken?: string | null;
    pageAccessToken: string;
  }) => Promise<FacebookGraphSendResult>;
  fetchUserProfile?: (params: {
    psid: string;
    pageAccessToken: string;
  }) => Promise<string | null>;
  recordDiagnostic?: (status: string) => Promise<void>;
}

export interface FacebookWebhookResult {
  commentsProcessed: number;
  commentRepliesSent: number;
  privateDmsSent: number;
  messagesProcessed: number;
  messengerRepliesSent: string[];
  aiDiagnostic: string | null;
}

export async function processFacebookWebhookPost(
  payload: unknown,
  deps: ProcessFacebookWebhookDeps = {},
): Promise<FacebookWebhookResult> {
  const store = deps.store ?? drizzleFacebookStore;
  const cfg = deps.config ?? (await getFacebookRuntimeConfig());
  const geminiKey = (deps.geminiApiKey ?? getGeminiApiKey()).trim();
  const waCreds = getWhatsAppConfig();

  const extractOrderDetailsFn =
    deps.extractOrderDetails ??
    ((p) => extractOrderContactDetails(p));
  const postCommentFn =
    deps.postCommentReply ?? ((p) => postFacebookCommentReply(p));
  const sendPrivateDmFn =
    deps.sendPrivateDm ?? ((p) => sendFacebookPrivateReply(p));
  const sendMessengerTextFn =
    deps.sendMessengerText ?? ((p) => sendMessengerTextMessage(p));
  const sendMessengerMediaFn =
    deps.sendMessengerMedia ?? ((p) => sendMessengerMediaMessage(p));
  const fetchProfileFn =
    deps.fetchUserProfile ?? ((p) => fetchMessengerUserProfile(p));
  const recordDiagnosticFn =
    deps.recordDiagnostic ??
    (deps.store ? async () => undefined : recordAiDiagnosticStatus);

  const { comments, messages } = extractFacebookWebhookEvents(payload);
  let commentRepliesSent = 0;
  let privateDmsSent = 0;
  const messengerRepliesSent: string[] = [];
  let aiDiagnostic: string | null = null;

  const setDiagnostic = async (status: string) => {
    aiDiagnostic = status;
    await recordDiagnosticFn(status).catch(() => undefined);
  };

  // --- PART A: Page Feed Comment Auto-Reply + Private DM ---
  if (cfg.fbCommentAutoReplyEnabled) {
    for (const c of comments) {
      if (cfg.pageId && c.commenterId === cfg.pageId) {
        const already = await store.findCommentLogByCommentId(c.commentId);
        if (!already) {
          await store.insertCommentLog({
            commentId: c.commentId,
            postId: c.postId,
            parentCommentId: c.parentCommentId,
            commenterId: c.commenterId || cfg.pageId,
            commenterName: c.commenterName,
            commentText: c.commentText,
            publicReplyText: null,
            publicReplyId: null,
            privateDmSent: false,
            privateDmText: null,
            status: "skipped_self",
            errorMessage: null,
          });
        }
        continue;
      }

      const existing = await store.findCommentLogByCommentId(c.commentId);
      if (existing) continue;

      if (isSpamFacebookComment(c.commentText)) {
        await store.insertCommentLog({
          commentId: c.commentId,
          postId: c.postId,
          parentCommentId: c.parentCommentId,
          commenterId: c.commenterId || "unknown",
          commenterName: c.commenterName,
          commentText: c.commentText,
          publicReplyText: null,
          publicReplyId: null,
          privateDmSent: false,
          privateDmText: null,
          status: "skipped_spam",
          errorMessage: null,
        });
        continue;
      }

      const publicReplyText = deps.generateCommentReply
        ? sanitizeAiBrandOutput(
            await deps.generateCommentReply({
              commentText: c.commentText,
              apiKey: geminiKey,
            }),
          )
        : await generateFacebookCommentPublicReply({
            commentText: c.commentText,
            apiKey: geminiKey,
          });

      const privateDmText = buildCommentPrivateDmText(c.commentText);

      const publicRes = await postCommentFn({
        commentId: c.commentId,
        message: publicReplyText,
        pageAccessToken: cfg.pageAccessToken,
      });

      const dmRes = await sendPrivateDmFn({
        pageId: cfg.pageId || "me",
        commentId: c.commentId,
        text: privateDmText,
        pageAccessToken: cfg.pageAccessToken,
      });

      if (publicRes.ok) commentRepliesSent += 1;
      if (dmRes.ok) privateDmsSent += 1;

      const errors = [
        !publicRes.ok ? publicRes.error : null,
        !dmRes.ok ? dmRes.error : null,
      ].filter(Boolean);

      await store.insertCommentLog({
        commentId: c.commentId,
        postId: c.postId,
        parentCommentId: c.parentCommentId,
        commenterId: c.commenterId || "unknown",
        commenterName: c.commenterName,
        commentText: c.commentText,
        publicReplyText,
        publicReplyId: publicRes.ok ? publicRes.messageId : null,
        privateDmSent: dmRes.ok,
        privateDmText,
        status: publicRes.ok || dmRes.ok ? "replied" : "error",
        errorMessage: errors.length > 0 ? errors.join(" | ").slice(0, 500) : null,
      });
    }
  }

  // --- PART B: Messenger Direct Messages ---
  const debounceMs =
    typeof deps.debounceMs === "number"
      ? deps.debounceMs
      : DEFAULT_RAPID_DEBOUNCE_MS;

  for (const ev of messages) {
    if (cfg.pageId && ev.psid === cfg.pageId) continue;

    let conv = await store.upsertMessengerConversation({
      psid: ev.psid,
      customerName: null,
      adId: ev.adId,
      headline: ev.headline,
      lastMessageAt: ev.receivedAt,
    });

    if (!conv.customer_name && cfg.pageAccessToken) {
      const profileName = await fetchProfileFn({
        psid: ev.psid,
        pageAccessToken: cfg.pageAccessToken,
      });
      if (profileName) {
        await store.updateConversationCustomerName(conv.id, profileName);
        conv = { ...conv, customer_name: profileName };
      }
    }

    const msgRes = await store.insertMessageIdempotent({
      conversationId: conv.id,
      waMessageId: ev.messageId,
      direction: "inbound",
      senderType: "customer",
      body: ev.text,
      createdAt: ev.receivedAt,
    });

    if (!msgRes.inserted) continue;

    latestMessengerInboundByConv.set(conv.id, ev.messageId);
    if (debounceMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, debounceMs));
      if (latestMessengerInboundByConv.get(conv.id) !== ev.messageId) {
        continue;
      }
    }

    if (!cfg.messengerAiEnabled) {
      await setDiagnostic("Messenger AI Auto-Reply is OFF");
      continue;
    }

    const thirtyMinutesAgo = new Date(Date.now() - HUMAN_TAKEOVER_WINDOW_MS);
    const hasRecentHuman = await store.hasRecentHumanReply(
      conv.id,
      thirtyMinutesAgo,
    );
    if (conv.status === "closed" || hasRecentHuman) {
      await setDiagnostic("Messenger: Human takeover active (30m pause)");
      continue;
    }

    const [recentMessages, activeProducts] = await Promise.all([
      store.getRecentMessages(conv.id, 20),
      store.listActiveProducts(),
    ]);

    const alreadyConfirmedInChat = recentMessages.some(
      (m) =>
        m.direction === "outbound" &&
        m.body.includes(EXACT_ORDER_CONFIRMED_REPLY),
    );

    let replyTextToSend: string | null = null;
    let winningModel = "messenger-ai";

    // Stage 5: Manual Order Confirmation (Name + Phone + Full Address -> NO automatic DB order insert)
    if (!alreadyConfirmedInChat && conv.auto_order_id === null) {
      const extracted = await extractOrderDetailsFn({
        messages: recentMessages,
        apiKey: geminiKey,
      });

      if (extracted.allThreePresent && extracted.customerName) {
        await store.updateConversationCustomerName(
          conv.id,
          extracted.customerName,
        );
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

    // Media Vault Auto-Delivery for Messenger photo/video requests
    if (!replyTextToSend && !alreadyConfirmedInChat) {
      const mediaIntent = detectMediaAutoSendIntent(ev.text);
      if (mediaIntent !== "none" && cfg.pageAccessToken) {
        try {
          const vaultItems = await store.listAutoSendMedia();
          const matchedMedia = vaultItems.filter(
            (item) =>
              doesTriggerMatchIntent(item.auto_send_trigger, mediaIntent) &&
              (Boolean(item.source_url) || Boolean(item.meta_media_id)),
          );
          const sentTypes: Array<"image" | "video"> = [];
          for (const item of matchedMedia) {
            const mediaSendRes = await sendMessengerMediaFn({
              recipientPsid: ev.psid,
              mediaType: item.media_type,
              sourceUrl: item.source_url,
              metaMediaId: item.meta_media_id,
              whatsappAccessToken: waCreds.accessToken,
              pageAccessToken: cfg.pageAccessToken,
            });
            if (mediaSendRes.ok) {
              sentTypes.push(item.media_type);
              await store.insertMessageIdempotent({
                conversationId: conv.id,
                waMessageId: mediaSendRes.messageId,
                direction: "outbound",
                senderType: "ai",
                body: buildMediaOutboundMessageBody(
                  item.media_type,
                  item.title,
                  sanitizeMediaCaption(item.caption),
                ),
                createdAt: new Date(),
              });
            }
          }
          if (sentTypes.length > 0) {
            replyTextToSend = buildMediaFollowUpBanglaReply(sentTypes);
            winningModel = "messenger-auto-media";
          }
        } catch (err) {
          console.warn(
            "[facebook-messenger] Media vault send skipped:",
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }

    // 4-Step Consultative Sales Funnel -> Explicit Card -> 9-Model Gemini + 5,000 Templates
    if (!replyTextToSend) {
      const stage3AlreadyShown = recentMessages.some(
        (m) =>
          m.direction === "outbound" &&
          (/AYAT Premium Hearing Aid সম্পর্কে জানাতে চাই/.test(m.body) ||
            /আপনি কি পণ্যটি সম্পর্কে আরও কিছু জানতে চান/.test(m.body)),
      );

      const funnelMatch = !alreadyConfirmedInChat
        ? detectConsultativeFunnelReply(recentMessages, ev.text, null)
        : null;

      if (funnelMatch) {
        replyTextToSend = funnelMatch.reply;
        winningModel = funnelMatch.stage;
      } else if (
        !deps.generateReply &&
        !alreadyConfirmedInChat &&
        !stage3AlreadyShown &&
        isFullProductCardIntent(ev.text)
      ) {
        replyTextToSend = EXACT_PRODUCT_ORDER_CARD;
        winningModel = "ayat-product-card";
      } else if (deps.generateReply) {
        const text = await deps.generateReply({
          messages: recentMessages,
          customerNameHint: conv.customer_name,
          availableProducts: activeProducts,
          existingOrderNumber: null,
          apiKey: geminiKey,
        });
        if (text && text.trim()) {
          replyTextToSend = sanitizeAiBrandOutput(text);
          winningModel = "custom";
        }
      } else {
        const genRes = await generateBanglaWhatsAppAutoReplyWithStatus({
          messages: recentMessages,
          customerNameHint: conv.customer_name,
          availableProducts: activeProducts,
          existingOrderNumber: null,
          apiKey: geminiKey,
        });
        if (!genRes.ok) {
          await setDiagnostic(genRes.error);
          continue;
        }
        replyTextToSend = genRes.text;
        winningModel = genRes.model;
      }
    }

    if (replyTextToSend && replyTextToSend.trim().length > 0) {
      const sendRes = await sendMessengerTextFn({
        recipientPsid: ev.psid,
        text: replyTextToSend,
        pageAccessToken: cfg.pageAccessToken,
      });

      if (sendRes.ok) {
        await store.insertMessageIdempotent({
          conversationId: conv.id,
          waMessageId: sendRes.messageId,
          direction: "outbound",
          senderType: "ai",
          body: replyTextToSend,
          createdAt: new Date(),
        });
        messengerRepliesSent.push(replyTextToSend);
        await setDiagnostic(`Messenger OK via ${winningModel} (${new Date().toISOString()})`);
      } else {
        await setDiagnostic(sendRes.error);
      }
    }
  }

  return {
    commentsProcessed: comments.length,
    commentRepliesSent,
    privateDmsSent,
    messagesProcessed: messages.length,
    messengerRepliesSent,
    aiDiagnostic,
  };
}

export async function listRecentFacebookCommentLogs(
  limit = 50,
): Promise<FacebookCommentLogRow[]> {
  return withWhatsAppSchemaHealing(async () => {
    return db
      .select()
      .from(facebookCommentLogs)
      .orderBy(desc(facebookCommentLogs.id))
      .limit(Math.min(Math.max(limit, 1), 150));
  });
}
