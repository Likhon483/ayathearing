import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import {
  GET as getWhatsAppWebhook,
  POST as postWhatsAppWebhook,
} from "../app/api/webhooks/whatsapp/route";
import { getPool } from "../db";
import type {
  OrderRow,
  ProductRow,
  WhatsappConversationRow,
  WhatsappMediaRow,
  WhatsappMessageRow,
} from "../db/schema";
import {
  dispatchMetaOutboxById,
  type OutboxRecordSnapshot,
  type OutboxRepository,
  PROCESSING_LEASE_PREFIX,
} from "../lib/meta/capi";
import { createAdminOrder, type OrdersStore } from "../lib/orders";
import { resolveProductLookupCandidates } from "../lib/products";
import {
  AYAT_HUMAN_TEMPLATES,
  AYAT_TEMPLATE_CATEGORIES,
  EXACT_ORDER_CONFIRMED_REPLY,
  EXACT_PRODUCT_ORDER_CARD,
  findRelevantAyatTemplates,
} from "../lib/whatsapp/ayat-templates";
import { extractOrderContactDetails } from "../lib/whatsapp/ai-detector";
import {
  buildFunnelStage3Presentation,
  FUNNEL_STAGE_1_WELCOME,
  FUNNEL_STAGE_2_PROBLEM_FAMILY,
  FUNNEL_STAGE_2_PROBLEM_SELF,
  FUNNEL_STAGE_4_COLLECT_ORDER,
  generateBanglaWhatsAppAutoReply,
  generateBanglaWhatsAppAutoReplyWithStatus,
  OFFICIAL_BRAND_PRODUCT_NAME,
  OFFICIAL_SUPPORT_PHONE,
  sanitizeAiBrandOutput,
} from "../lib/whatsapp/ai-reply";
import {
  sendWhatsAppMediaMessage,
  sendWhatsAppTextMessage,
  uploadMediaToWhatsAppCloud,
} from "../lib/whatsapp/client";
import {
  callGeminiWithFallback,
  GEMINI_MODELS_PRIORITY_CHAIN,
} from "../lib/whatsapp/gemini-client";
import {
  buildMediaFollowUpBanglaReply,
  detectMediaAutoSendIntent,
  isMetaMediaStale,
  validateMediaUploadFile,
} from "../lib/whatsapp/media-utils";
import {
  processWhatsAppWebhookPost,
  type WhatsAppStore,
} from "../lib/whatsapp/service";
import { verifyMetaWebhookSignature } from "../lib/whatsapp/webhook";

test.after(async () => {
  await getPool().end().catch(() => undefined);
});

function createInMemoryWhatsAppStore(productsList: ProductRow[]) {
  const conversations = new Map<string, WhatsappConversationRow>();
  const conversationsById = new Map<number, WhatsappConversationRow>();
  const messagesByWaId = new Map<string, WhatsappMessageRow>();
  const messagesList: WhatsappMessageRow[] = [];
  let nextConvId = 1;
  let nextMsgId = 1;

  const store: WhatsAppStore = {
    async upsertConversationFromInbound(input) {
      let existing = conversations.get(input.waPhone);
      if (!existing) {
        existing = {
          id: nextConvId++,
          channel: "whatsapp",
          wa_phone: input.waPhone,
          external_user_id: null,
          customer_name: input.customerName,
          ctwa_clid: input.ctwaClid,
          ad_id: input.adId,
          headline: input.headline,
          last_message_at: input.lastMessageAt,
          auto_order_id: null,
          status: "open",
          created_at: new Date(),
        };
        conversations.set(input.waPhone, existing);
        conversationsById.set(existing.id, existing);
        return { ...existing };
      }

      existing.customer_name = input.customerName || existing.customer_name;
      existing.ctwa_clid = input.ctwaClid || existing.ctwa_clid;
      existing.ad_id = input.adId || existing.ad_id;
      existing.headline = input.headline || existing.headline;
      existing.last_message_at = input.lastMessageAt;
      return { ...existing };
    },

    async insertMessageIdempotent(input) {
      const existing = messagesByWaId.get(input.waMessageId);
      if (existing) {
        return { inserted: false, message: existing };
      }
      const created: WhatsappMessageRow = {
        id: nextMsgId++,
        conversation_id: input.conversationId,
        wa_message_id: input.waMessageId,
        direction: input.direction,
        sender_type:
          input.senderType ??
          (input.direction === "inbound" ? "customer" : "human"),
        body: input.body,
        created_at: input.createdAt,
      };
      messagesByWaId.set(input.waMessageId, created);
      messagesList.push(created);
      return { inserted: true, message: created };
    },

    async getRecentMessages(conversationId, limit) {
      return messagesList
        .filter((m) => m.conversation_id === conversationId)
        .slice(-limit)
        .map((m) => ({
          direction: m.direction,
          body: m.body,
          createdAt: m.created_at,
        }));
    },

    async listActiveProducts() {
      return productsList
        .filter((p) => p.is_active)
        .map((p) => ({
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
      return messagesList.some(
        (m) =>
          m.conversation_id === conversationId &&
          m.direction === "outbound" &&
          m.sender_type !== "ai" &&
          m.created_at.getTime() >= since.getTime(),
      );
    },

    async claimAutoOrderForConversation(conversationId, orderId, customerName) {
      const conv = conversationsById.get(conversationId);
      if (!conv || conv.auto_order_id !== null) {
        return false;
      }
      conv.auto_order_id = orderId;
      conv.status = "ordered";
      if (customerName && customerName.trim().length >= 2) {
        conv.customer_name = customerName.trim();
      }
      return true;
    },

    async updateConversationCustomerName(conversationId, customerName) {
      const conv = conversationsById.get(conversationId);
      if (conv && customerName.trim().length >= 2) {
        conv.customer_name = customerName.trim();
      }
    },
  };

  return { store, conversations, messagesList };
}

function createInMemoryOrderAndOutboxStores(product: ProductRow) {
  const ordersById = new Map<number, OrderRow>();
  const ordersByIdem = new Map<string, OrderRow>();
  const outboxRows = new Map<number, OutboxRecordSnapshot & { sent_at: Date | null }>();
  let nextOrderId = 40;
  let nextOutboxId = 70;

  const ordersStore: OrdersStore = {
    async findByIdempotencyKey(key) {
      return ordersByIdem.get(key) ?? null;
    },
    async hasRecentActiveOrder() {
      return false;
    },
    async findActiveProductBySlug(slug) {
      const { slugCandidates, lowerName } = resolveProductLookupCandidates(slug);
      return slugCandidates.includes(product.slug) ||
        product.name.toLowerCase() === lowerName
        ? product
        : null;
    },
    async createOrderWithOutbox({
      orderValues,
      resolveEventId,
      buildCapiPayloadJson,
      enqueueOutbox,
    }) {
      const orderId = nextOrderId++;
      const orderNumber = `AYAT-${1000 + orderId}`;
      const eventId = resolveEventId(orderId);
      const row: OrderRow = {
        id: orderId,
        order_number: orderNumber,
        product_id: orderValues.product_id,
        product_slug: orderValues.product_slug,
        product_name: orderValues.product_name,
        unit_price: orderValues.unit_price,
        quantity: orderValues.quantity,
        delivery_charge: orderValues.delivery_charge,
        total_amount: orderValues.total_amount,
        customer_name: orderValues.customer_name,
        phone: orderValues.phone,
        district: orderValues.district,
        upazila: orderValues.upazila,
        full_address: orderValues.full_address,
        note: orderValues.note ?? null,
        status: orderValues.status ?? "placed",
        order_source: orderValues.order_source ?? "whatsapp",
        ctwa_clid: orderValues.ctwa_clid ?? null,
        fbclid: orderValues.fbclid ?? null,
        idempotency_key: orderValues.idempotency_key,
        event_id: eventId,
        fbp: orderValues.fbp ?? null,
        fbc: orderValues.fbc ?? null,
        campaign_id: orderValues.campaign_id ?? null,
        adset_id: orderValues.adset_id ?? null,
        ad_id: orderValues.ad_id ?? null,
        utm_source: orderValues.utm_source ?? null,
        utm_medium: orderValues.utm_medium ?? null,
        client_ip: orderValues.client_ip ?? null,
        user_agent: orderValues.user_agent ?? null,
        created_at: new Date(),
        updated_at: new Date(),
      };
      ordersById.set(orderId, row);
      ordersByIdem.set(row.idempotency_key, row);

      let outboxId: number | null = null;
      if (enqueueOutbox) {
        outboxId = nextOutboxId++;
        outboxRows.set(outboxId, {
          id: outboxId,
          event_id: eventId,
          payload_json: buildCapiPayloadJson(eventId),
          status: "pending",
          attempts: 0,
          last_error: null,
          sent_at: null,
        });
      }

      return { orderId, orderNumber, eventId, outboxId };
    },
  };

  const outboxRepo: OutboxRepository = {
    async claimForProcessing(outboxId, nowIso, leaseUntilIso, maxAttempts) {
      const row = outboxRows.get(outboxId);
      if (!row || (row.status !== "pending" && row.status !== "failed")) {
        return { claimed: false, currentStatus: row?.status ?? null };
      }
      if (typeof maxAttempts === "number" && row.attempts >= maxAttempts) {
        return { claimed: false, currentStatus: row.status };
      }
      const nowMarker = `${PROCESSING_LEASE_PREFIX}${nowIso}`;
      if (row.last_error?.startsWith(PROCESSING_LEASE_PREFIX) && row.last_error >= nowMarker) {
        return { claimed: false, currentStatus: row.status };
      }
      row.attempts += 1;
      row.last_error = `${PROCESSING_LEASE_PREFIX}${leaseUntilIso}`;
      return { claimed: true, row: { ...row } };
    },
    async markSent(outboxId, sentAt) {
      const row = outboxRows.get(outboxId);
      if (!row) return;
      row.status = "sent";
      row.last_error = null;
      row.sent_at = sentAt;
    },
    async markFailed(outboxId, err) {
      const row = outboxRows.get(outboxId);
      if (!row) return;
      row.status = "failed";
      row.last_error = err;
    },
    async listRetryCandidates() {
      return [];
    },
  };

  return { ordersStore, outboxRepo, ordersById, outboxRows };
}

const SAMPLE_PRODUCT: ProductRow = {
  id: 1,
  slug: "ayat-premium-hearing-aid",
  name: "AYAT Premium Hearing Aid",
  subtitle: "৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি",
  offer_price: 2490,
  regular_price: 3690,
  delivery_charge: 0,
  warranty_text: "৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি",
  delivery_time_text: "২ থেকে ৪ দিনের মধ্যে হাতে পাবেন।",
  max_qty: 5,
  is_active: true,
  updated_at: new Date(),
};

test("WhatsApp webhook GET verifies hub.verify_token and rejects mismatches with 403", async () => {
  const previousToken = process.env.WHATSAPP_VERIFY_TOKEN;
  process.env.WHATSAPP_VERIFY_TOKEN = "ayat_wa_verify_2026";

  try {
    const validReq = new NextRequest(
      "https://app.ayathearingcare.com/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=ayat_wa_verify_2026&hub.challenge=CHALLENGE_9988",
    );
    const okRes = await getWhatsAppWebhook(validReq);
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), "CHALLENGE_9988");

    const invalidReq = new NextRequest(
      "https://app.ayathearingcare.com/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=CHALLENGE_9988",
    );
    const badRes = await getWhatsAppWebhook(invalidReq);
    assert.equal(badRes.status, 403);
  } finally {
    if (previousToken === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN;
    else process.env.WHATSAPP_VERIFY_TOKEN = previousToken;
  }
});

test("X-Hub-Signature-256 HMAC validation accepts signed payloads and rejects tampered requests", async () => {
  const secret = "super_meta_app_secret_2026";
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const digest = crypto
    .createHmac("sha256", secret)
    .update(body, "utf8")
    .digest("hex");

  assert.equal(
    verifyMetaWebhookSignature(body, `sha256=${digest}`, secret),
    true,
  );
  assert.equal(
    verifyMetaWebhookSignature(body, "sha256=0000000000000000000000000000000000000000000000000000000000000000", secret),
    false,
  );

  const previousSecret = process.env.META_APP_SECRET;
  process.env.META_APP_SECRET = secret;
  try {
    const unsignedReq = new NextRequest(
      "https://app.ayathearingcare.com/api/webhooks/whatsapp",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      },
    );
    const unsignedRes = await postWhatsAppWebhook(unsignedReq);
    assert.equal(unsignedRes.status, 401);

    const signedReq = new NextRequest(
      "https://app.ayathearingcare.com/api/webhooks/whatsapp",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-hub-signature-256": `sha256=${digest}`,
        },
        body,
      },
    );
    const signedRes = await postWhatsAppWebhook(signedReq);
    assert.equal(signedRes.status, 200);
    const json = (await signedRes.json()) as { status: string; received: boolean };
    assert.equal(json.status, "ok");
    assert.equal(json.received, true);
  } finally {
    if (previousSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = previousSecret;
  }
});

test("Webhook captures ctwa_clid referral, enforces wa_message_id idempotency, sends manual-order confirmation without auto-DB order, and manual admin creation dispatches chat CAPI", async () => {
  const { store, conversations, messagesList } = createInMemoryWhatsAppStore([
    SAMPLE_PRODUCT,
  ]);
  const { ordersStore, outboxRepo, ordersById, outboxRows } =
    createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  const capiRequests: Array<{ url: string; body: string }> = [];
  const metaConfig = () => ({
    pixelId: "995821043491615",
    accessToken: "mock_meta_capi_token",
    testEventCode: "",
  });

  const inboundPayload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: "wamid.HBgNODgwMTcxMTIyMzM0NBUCABIYFjNFQjA=",
                  from: "8801711223344",
                  timestamp: "1796889600",
                  type: "text",
                  text: {
                    body: "নাম: রফিকুল ইসলাম, ফোন ০১৭১১২২৩৩৪৪, ঠিকানা: মিরপুর ১০, ঢাকা।",
                  },
                  referral: {
                    source_id: "ad_99887766",
                    headline: "AYAT Premium Hearing Aid",
                    ctwa_clid: "ctwa_clid_live_xyz_123",
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const sentReplies: string[] = [];
  const firstRun = await processWhatsAppWebhookPost(inboundPayload, {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: true,
    whatsappConfig: { phoneNumberId: "123", accessToken: "tok" },
    sendWhatsAppReply: async (params) => {
      sentReplies.push(params.body);
      return { ok: true, waMessageId: `wamid.out.${sentReplies.length}` };
    },
  });

  // Webhook MUST NOT insert orders automatically; it keeps status open and replies with exact confirmation text
  assert.equal(firstRun.messagesInserted, 1);
  assert.equal(firstRun.autoOrdersCreated.length, 0);
  assert.equal(ordersById.size, 0);
  assert.equal(sentReplies.length, 1);
  assert.equal(sentReplies[0], EXACT_ORDER_CONFIRMED_REPLY);

  const conv = conversations.get("8801711223344");
  assert.ok(conv);
  assert.equal(conv.ctwa_clid, "ctwa_clid_live_xyz_123");
  assert.equal(conv.ad_id, "ad_99887766");
  assert.equal(conv.headline, "AYAT Premium Hearing Aid");
  assert.equal(conv.customer_name, "রফিকুল ইসলাম");
  assert.equal(conv.status, "open");
  assert.equal(conv.auto_order_id, null);

  // Admin clicks "+ Create Order from Chat" -> dispatches Meta CAPI Purchase with ctwa_clid
  const manualOrder = await createAdminOrder(
    {
      product_slug: "j-886",
      customer_name: conv.customer_name ?? "রফিকুল ইসলাম",
      phone: "01711223344",
      full_address: "মিরপুর ১০, ঢাকা",
      district: "",
      upazila: "",
      quantity: 1,
      discount_amount: 0,
      note: "Created from WhatsApp Inbox",
      order_source: "whatsapp",
      status: "placed",
      ctwa_clid: conv.ctwa_clid,
      fbclid: null,
      fbc: null,
      fbp: null,
      campaign_id: null,
      adset_id: null,
      ad_id: conv.ad_id,
      utm_source: "meta_ctwa",
      utm_medium: "whatsapp",
    },
    { adminId: 1 },
    ordersStore,
  );

  assert.ok(manualOrder.outboxId !== null);
  const dispatched = await dispatchMetaOutboxById(manualOrder.outboxId!, {
    deps: {
      repo: outboxRepo,
      metaConfig,
      fetchFn: (async (url, init) => {
        capiRequests.push({
          url: String(url),
          body: String(init?.body ?? ""),
        });
        return new Response(JSON.stringify({ events_received: 1 }), {
          status: 200,
        });
      }) as typeof fetch,
    },
  });
  assert.equal(dispatched, true);

  const savedOrder = ordersById.get(manualOrder.orderId);
  assert.ok(savedOrder);
  assert.equal(savedOrder.order_source, "whatsapp");
  assert.equal(savedOrder.ctwa_clid, "ctwa_clid_live_xyz_123");
  assert.equal(savedOrder.ad_id, "ad_99887766");
  assert.equal(savedOrder.total_amount, 2490);

  // Verify CAPI Purchase dispatch used chat + whatsapp + ctwa_clid
  assert.equal(capiRequests.length, 1);
  const firstCapiReq = capiRequests[0];
  assert.ok(firstCapiReq);
  const sentBody = JSON.parse(firstCapiReq.body) as {
    data: Array<{
      event_name: string;
      event_id: string;
      action_source: string;
      messaging_channel?: string;
      user_data: { ph: [string]; ctwa_clid?: string };
      custom_data: { currency: string; value: number };
    }>;
  };
  const firstSentEvent = sentBody.data[0];
  assert.ok(firstSentEvent);
  assert.equal(firstSentEvent.event_name, "Purchase");
  assert.equal(firstSentEvent.event_id, savedOrder.event_id);
  assert.equal(firstSentEvent.action_source, "business_messaging");
  assert.equal(firstSentEvent.messaging_channel, "whatsapp");
  assert.equal(firstSentEvent.user_data.ctwa_clid, "ctwa_clid_live_xyz_123");
  assert.equal(firstSentEvent.custom_data.currency, "BDT");
  assert.equal(firstSentEvent.custom_data.value, 2490);
  assert.equal(Array.from(outboxRows.values())[0]?.status, "sent");

  // Re-delivering identical wa_message_id must be skipped cleanly
  const duplicateRun = await processWhatsAppWebhookPost(inboundPayload, {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: false,
  });

  assert.equal(duplicateRun.messagesInserted, 0);
  assert.equal(duplicateRun.duplicatesSkipped, 1);
  assert.equal(duplicateRun.autoOrdersCreated.length, 0);
  assert.equal(messagesList.length, 2);
  assert.equal(ordersById.size, 1);
});

test("Gemini AI Auto-Reply answers customer question in Bangla via Graph API and stores outbound AI message", async () => {
  const { store, messagesList } = createInMemoryWhatsAppStore([SAMPLE_PRODUCT]);
  const { ordersStore } = createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  const graphCalls: Array<{ url: string; body: string; auth: string }> = [];
  const geminiPrompts: string[] = [];

  const mockGeminiReplyFetch = (async (_url, init) => {
    geminiPrompts.push(String(init?.body ?? ""));
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "আসসালামু আলাইকুম! আমাদের J-886 রিচার্জেবল হিয়ারিং ডিভাইসটির অফার মূল্য ২,৪৯০ টাকা এবং সারা বাংলাদেশে ডেলিভারি সম্পূর্ণ ফ্রি। অর্ডার কনফার্ম করতে আপনার নাম, মোবাইল নম্বর এবং পূর্ণ ঠিকানা দিন।",
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const mockGraphFetch = (async (url, init) => {
    const headers = init?.headers as Record<string, string> | undefined;
    graphCalls.push({
      url: String(url),
      body: String(init?.body ?? ""),
      auth: headers?.Authorization ?? "",
    });
    return new Response(
      JSON.stringify({
        messaging_product: "whatsapp",
        messages: [{ id: "wamid.out.ai.101" }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const inquiryPayload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [
                { wa_id: "8801812345678", profile: { name: "Kamrul Hasan" } },
              ],
              messages: [
                {
                  id: "wamid.in.query.1",
                  from: "8801812345678",
                  timestamp: "1796890000",
                  type: "text",
                  text: { body: "J-886 এর দাম কত এবং ডেলিভারি চার্জ কেমন?" },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const result = await processWhatsAppWebhookPost(inquiryPayload, {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: true,
    whatsappConfig: {
      phoneNumberId: "9988776655",
      accessToken: "wa_cloud_token_123",
    },
    detectOrder: async () => null,
    generateReply: (params) =>
      generateBanglaWhatsAppAutoReply({
        ...params,
        fetchFn: mockGeminiReplyFetch,
      }),
    sendWhatsAppReply: (params) =>
      sendWhatsAppTextMessage({
        ...params,
        fetchFn: mockGraphFetch,
      }),
  });

  assert.equal(result.messagesInserted, 1);
  assert.equal(result.autoOrdersCreated.length, 0);
  assert.equal(result.aiRepliesSent.length, 1);
  assert.ok(result.aiDiagnostic?.startsWith("OK via "));
  assert.equal(geminiPrompts.length, 1);
  assert.ok(geminiPrompts[0]?.includes(OFFICIAL_BRAND_PRODUCT_NAME));
  assert.ok(!geminiPrompts[0]?.includes("J-886"));
  assert.ok(geminiPrompts[0]?.includes(OFFICIAL_SUPPORT_PHONE));
  assert.ok(geminiPrompts[0]?.includes("Replacement Guarantee"));
  assert.ok(geminiPrompts[0]?.includes("৳৩,৬৯০"));
  assert.ok(geminiPrompts[0]?.includes("২৪৯০৳"));

  assert.equal(graphCalls.length, 1);
  assert.ok(graphCalls[0]?.url.includes("/9988776655/messages"));
  assert.equal(graphCalls[0]?.auth, "Bearer wa_cloud_token_123");
  const graphBody = JSON.parse(graphCalls[0]!.body) as {
    to: string;
    text: { body: string };
  };
  assert.equal(graphBody.to, "8801812345678");
  assert.ok(!graphBody.text.body.includes("J-886"));
  assert.ok(graphBody.text.body.includes(OFFICIAL_BRAND_PRODUCT_NAME));
  assert.ok(graphBody.text.body.includes("২,৪৯০"));

  assert.equal(messagesList.length, 2);
  assert.equal(messagesList[1]?.direction, "outbound");
  assert.equal(messagesList[1]?.sender_type, "ai");
  assert.equal(messagesList[1]?.wa_message_id, "wamid.out.ai.101");
});

test("Multi-turn customer Name, Bangla-digit Phone, and Address triggers exact confirmation reply without auto-creating DB order", async () => {
  const { store, conversations, messagesList } = createInMemoryWhatsAppStore([
    SAMPLE_PRODUCT,
  ]);
  const { ordersStore, ordersById } =
    createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  const sentBodies: string[] = [];

  // Turn 1: Customer provides Name + Bangla-digit phone, missing Address
  const turn1 = await processWhatsAppWebhookPost(
    {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.in.turn.1",
                    from: "8801911223344",
                    timestamp: "1796891000",
                    type: "text",
                    text: {
                      body: "নাম: নাদিয়া রহমান, মোবাইল: ০১৯১১২২৩৩৪৪",
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      store,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: true,
      whatsappConfig: { phoneNumberId: "9988", accessToken: "tok" },
      extractOrderDetails: (params) =>
        extractOrderContactDetails({ ...params, apiKey: "" }),
      sendWhatsAppReply: async (params) => {
        sentBodies.push(params.body);
        return { ok: true, waMessageId: `wamid.out.turn.${sentBodies.length}` };
      },
    },
  );

  assert.equal(turn1.autoOrdersCreated.length, 0);
  assert.equal(ordersById.size, 0);
  assert.equal(sentBodies.length, 1);
  assert.ok(sentBodies[0]!.includes("ঠিকানা"));
  assert.ok(!/ভাইয়া|ভাই|আপু|স্যার|ম্যাডাম/.test(sentBodies[0]!));

  // Turn 2: Customer provides Address -> all 3 details complete -> exact confirmation sent
  const turn2 = await processWhatsAppWebhookPost(
    {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.in.turn.2",
                    from: "8801911223344",
                    timestamp: "1796891050",
                    type: "text",
                    text: {
                      body: "ঠিকানা: ধানমন্ডি ১৫, ঢাকা",
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      store,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: true,
      whatsappConfig: { phoneNumberId: "9988", accessToken: "tok" },
      extractOrderDetails: (params) =>
        extractOrderContactDetails({ ...params, apiKey: "" }),
      sendWhatsAppReply: async (params) => {
        sentBodies.push(params.body);
        return { ok: true, waMessageId: `wamid.out.turn.${sentBodies.length}` };
      },
    },
  );

  assert.equal(turn2.autoOrdersCreated.length, 0);
  assert.equal(ordersById.size, 0);
  assert.equal(sentBodies.length, 2);
  assert.equal(sentBodies[1], EXACT_ORDER_CONFIRMED_REPLY);
  assert.equal(conversations.get("8801911223344")?.customer_name, "নাদিয়া রহমান");
  assert.equal(conversations.get("8801911223344")?.status, "open");
  assert.equal(messagesList[messagesList.length - 1]?.sender_type, "ai");
});

test("Smart Human Takeover pauses AI auto-reply when human replied within 30m or chat is closed", async () => {
  const { store, conversations, messagesList } = createInMemoryWhatsAppStore([
    SAMPLE_PRODUCT,
  ]);
  const { ordersStore } = createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  let replyCalls = 0;
  const mockDeps = {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: true,
    whatsappConfig: {
      phoneNumberId: "9988776655",
      accessToken: "wa_cloud_token_123",
    },
    detectOrder: async () => null,
    generateReply: async () => {
      replyCalls += 1;
      return "হ্যালো!";
    },
    sendWhatsAppReply: async () => ({
      ok: true as const,
      waMessageId: `wamid.out.${replyCalls}`,
    }),
  };

  // Seed conversation with a recent human outbound message
  const conv = await store.upsertConversationFromInbound({
    waPhone: "8801611223344",
    customerName: "Tariq",
    ctwaClid: null,
    adId: null,
    headline: null,
    lastMessageAt: new Date(),
  });
  await store.insertMessageIdempotent({
    conversationId: conv.id,
    waMessageId: "wamid.human.1",
    direction: "outbound",
    senderType: "human",
    body: "আমি এডমিন বলছি, বলুন কিভাবে সাহায্য করতে পারি?",
    createdAt: new Date(),
  });

  const payload1 = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: "wamid.in.takeover.1",
                  from: "8801611223344",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: "হ্যালো ভাই" },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const res1 = await processWhatsAppWebhookPost(payload1, mockDeps);
  assert.equal(res1.messagesInserted, 1);
  assert.equal(res1.aiRepliesSent.length, 0);
  assert.equal(replyCalls, 0);

  // Closed conversation also skips AI auto-reply even with no human reply
  const closedConv = await store.upsertConversationFromInbound({
    waPhone: "8801511223344",
    customerName: "Sadia",
    ctwaClid: null,
    adId: null,
    headline: null,
    lastMessageAt: new Date(),
  });
  conversations.get(closedConv.wa_phone)!.status = "closed";

  const payload2 = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: "wamid.in.closed.1",
                  from: "8801511223344",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: "ধন্যবাদ" },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const res2 = await processWhatsAppWebhookPost(payload2, mockDeps);
  assert.equal(res2.messagesInserted, 1);
  assert.equal(res2.aiRepliesSent.length, 0);
  assert.equal(replyCalls, 0);
  assert.ok(messagesList.some((m) => m.wa_message_id === "wamid.in.closed.1"));
});

test("100-category 5000-template library enforces uniqueness, zero honorifics, fast lookup, and exact product card", async () => {
  assert.equal(AYAT_TEMPLATE_CATEGORIES.length, 100);
  assert.equal(AYAT_HUMAN_TEMPLATES.length, 5000);
  assert.equal(new Set(AYAT_HUMAN_TEMPLATES).size, 5000);

  for (const cat of AYAT_TEMPLATE_CATEGORIES) {
    assert.equal(cat.templates.length, 50);
  }

  for (const tpl of AYAT_HUMAN_TEMPLATES) {
    assert.ok(!tpl.includes("ভাইয়া"));
    assert.ok(!tpl.includes("ভাইয়া"));
    assert.ok(!tpl.includes("ভাই"));
    assert.ok(!tpl.includes("আপু"));
    assert.ok(!tpl.includes("স্যার"));
    assert.ok(!tpl.includes("ম্যাডাম"));
    assert.ok(!tpl.includes("J-886"));
    assert.ok(!/warranty|ওয়ারেন্টি|ওয়ারেন্টি/i.test(tpl));
    assert.ok(!tpl.includes("**"));
  }

  const startMs = performance.now();
  const matched = findRelevantAyatTemplates("দাম কত এবং ফ্রি ডেলিভারি আছে?", 6);
  const elapsedMs = performance.now() - startMs;
  assert.ok(elapsedMs < 50);
  assert.equal(matched.length, 6);

  const sanitized = sanitizeAiBrandOutput(
    "জি ভাইয়া, আমাদের **J-886 ডিভাইসে** ৩ মাসের ওয়ারেন্টি আছে আপু। স্যার, কল করুন ০১৪০২০৩৮৪৯৪। Better Hearing, Better Life",
  );
  assert.ok(!sanitized.includes("J-886"));
  assert.ok(sanitized.includes(OFFICIAL_BRAND_PRODUCT_NAME));
  assert.ok(sanitized.includes("ডিভাইসে"));
  assert.ok(!sanitized.includes("**"));
  assert.ok(!/(?:ভাইয়া|আপু|স্যার)/.test(sanitized));
  assert.ok(!sanitized.includes("Better Hearing, Better Life"));
  assert.ok(sanitized.includes("01402038494"));

  const { store, messagesList } = createInMemoryWhatsAppStore([SAMPLE_PRODUCT]);
  const { ordersStore, ordersById } =
    createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  // Asking "কীভাবে অর্ডার করব" returns exact full product card without creating DB order
  const sentReplies: string[] = [];
  const cardRes = await processWhatsAppWebhookPost(
    {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.in.card.1",
                    from: "8801722334455",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "কীভাবে অর্ডার করব বিস্তারিত জানান" },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      store,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: true,
      whatsappConfig: { phoneNumberId: "9988776655", accessToken: "wa_tok" },
      sendWhatsAppReply: async (params) => {
        sentReplies.push(params.body);
        return { ok: true, waMessageId: `wamid.out.card.${sentReplies.length}` };
      },
    },
  );

  assert.equal(cardRes.autoOrdersCreated.length, 0);
  assert.equal(ordersById.size, 0);
  assert.equal(sentReplies[0], EXACT_PRODUCT_ORDER_CARD);

  // Toggle OFF suppresses AI auto-reply completely
  const disabledResult = await processWhatsAppWebhookPost(
    {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.in.off.test",
                    from: "8801722334455",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "কত দিন লাগবে?" },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      store,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: false,
      whatsappConfig: {
        phoneNumberId: "9988776655",
        accessToken: "wa_cloud_token_123",
      },
      detectOrder: async () => null,
      generateReply: async () => "should-not-send",
      sendWhatsAppReply: async () => ({
        ok: true,
        waMessageId: "wamid.should.not.happen",
      }),
    },
  );

  assert.equal(disabledResult.messagesInserted, 1);
  assert.equal(disabledResult.aiRepliesSent.length, 0);
  assert.ok(messagesList.some((m) => m.wa_message_id === "wamid.in.off.test"));
});

test("9-model failover chain triggers across errors, formats Gemma safely without system_instruction, and falls back to /v1beta/models discovery", async () => {
  assert.deepEqual([...GEMINI_MODELS_PRIORITY_CHAIN], [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3-flash",
    "gemini-4-hydrogen",
    "gemma-4-31b-it",
    "gemma-4-26b-it",
  ]);

  // 1) Failover across first 7 Gemini models (429/404/503/empty/throw/400/429) -> succeeds on gemma-4-31b-it
  const calledModels: string[] = [];
  const bodiesByModel = new Map<string, string>();
  const tenMessages = Array.from({ length: 10 }, (_, idx) => ({
    direction: (idx % 2 === 0 ? "inbound" : "outbound") as "inbound" | "outbound",
    body: `MsgMarker_${idx + 1}`,
    createdAt: new Date(Date.now() + idx * 1000),
  }));

  const { generateBanglaWhatsAppAutoReplyWithStatus } = await import(
    "../lib/whatsapp/ai-reply"
  );

  const gemmaFallbackRes = await generateBanglaWhatsAppAutoReplyWithStatus({
    messages: tenMessages,
    customerNameHint: "Karim",
    availableProducts: [SAMPLE_PRODUCT],
    existingOrderNumber: null,
    apiKey: "  test_gemini_secret_key \n",
    fetchFn: (async (url, init) => {
      const urlStr = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      assert.equal(headers?.["x-goog-api-key"], "test_gemini_secret_key");
      assert.ok(!urlStr.includes("test_gemini_secret_key"));

      const match = urlStr.match(/\/models\/([^:]+):generateContent/);
      const modelName = decodeURIComponent(match?.[1] ?? "");
      calledModels.push(modelName);
      bodiesByModel.set(modelName, String(init?.body ?? ""));

      if (modelName === "gemini-3.5-flash-lite") {
        return new Response(JSON.stringify({ error: { message: "Quota" } }), { status: 429 });
      }
      if (modelName === "gemini-3.1-flash-lite") {
        return new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 404 });
      }
      if (modelName === "gemini-2.5-flash-lite") {
        return new Response(JSON.stringify({ error: { message: "Overloaded" } }), { status: 503 });
      }
      if (modelName === "gemini-3.8-flash") {
        return new Response(JSON.stringify({ candidates: [{ finishReason: "MAX_TOKENS" }] }), { status: 200 });
      }
      if (modelName === "gemini-3.6-flash") {
        throw new Error("Socket timeout");
      }
      if (modelName === "gemini-3-flash") {
        return new Response(JSON.stringify({ error: { message: "Bad request" } }), { status: 400 });
      }
      if (modelName === "gemini-4-hydrogen") {
        return new Response(JSON.stringify({ error: { message: "Rate limit" } }), { status: 429 });
      }
      if (modelName === "gemma-4-31b-it") {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: "দাম ২,৪৯০ টাকা। আপনার নামটি বলবেন?" }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch,
  });

  assert.equal(gemmaFallbackRes.ok, true);
  if (gemmaFallbackRes.ok) {
    assert.equal(gemmaFallbackRes.model, "gemma-4-31b-it");
    assert.ok(gemmaFallbackRes.text.includes("২,৪৯০"));
  }
  assert.deepEqual(calledModels, GEMINI_MODELS_PRIORITY_CHAIN.slice(0, 8));

  // Verify Gemma request excluded system_instruction and capped transcript to last 6 messages
  const gemmaBody = JSON.parse(bodiesByModel.get("gemma-4-31b-it") ?? "{}") as {
    system_instruction?: unknown;
    contents: Array<{ parts: Array<{ text: string }> }>;
    generationConfig: { responseMimeType?: unknown };
  };
  assert.equal(gemmaBody.system_instruction, undefined);
  assert.equal(gemmaBody.generationConfig.responseMimeType, undefined);
  const gemmaText = gemmaBody.contents[0]?.parts[0]?.text ?? "";
  assert.ok(gemmaText.includes("AYAT Premium Hearing Aid"));
  assert.ok(!gemmaText.includes("MsgMarker_1\n"));
  assert.ok(!gemmaText.includes("MsgMarker_4"));
  assert.ok(gemmaText.includes("MsgMarker_5"));
  assert.ok(gemmaText.includes("MsgMarker_10"));

  // 2) If all 9 hardcoded models fail, dynamically discover via GET /v1beta/models
  const discoveryCalls: string[] = [];
  const discoveryResult = await callGeminiWithFallback({
    apiKey: "test_gemini_secret_key",
    prompt: "হ্যালো",
    temperature: 0.2,
    fetchFn: (async (url, init) => {
      const urlStr = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      assert.equal(headers?.["x-goog-api-key"], "test_gemini_secret_key");

      if (urlStr === "https://generativelanguage.googleapis.com/v1beta/models") {
        discoveryCalls.push("LIST_MODELS");
        return new Response(
          JSON.stringify({
            models: [
              { name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-4-tts", supportedGenerationMethods: ["generateContent"] },
              { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
              { name: "models/gemini-3.1-flash-lite-preview", supportedGenerationMethods: ["generateContent"] },
            ],
          }),
          { status: 200 },
        );
      }

      const match = urlStr.match(/\/models\/([^:]+):generateContent/);
      const modelName = decodeURIComponent(match?.[1] ?? "");
      discoveryCalls.push(modelName);
      if (modelName === "gemini-3.1-flash-lite-preview") {
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "আসসালামু আলাইকুম!" }] } },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: { message: "Not available" } }), { status: 404 });
    }) as typeof fetch,
  });

  assert.equal(discoveryResult.ok, true);
  if (discoveryResult.ok) {
    assert.equal(discoveryResult.model, "gemini-3.1-flash-lite-preview");
    assert.equal(discoveryResult.text, "আসসালামু আলাইকুম!");
  }
  assert.ok(discoveryCalls.includes("LIST_MODELS"));
  assert.ok(!discoveryCalls.includes("gemini-2.0-flash"));
  assert.ok(!discoveryCalls.includes("gemini-4-tts"));

  // 3) Verify webhook captures Graph API failure in aiDiagnostic cleanly
  const { store } = createInMemoryWhatsAppStore([SAMPLE_PRODUCT]);
  const { ordersStore } = createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);
  const recordedDiagnostics: string[] = [];

  const failDiagResult = await processWhatsAppWebhookPost(
    {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.in.diag.1",
                    from: "8801811223344",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "হ্যালো" },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      store,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: true,
      whatsappConfig: { phoneNumberId: "", accessToken: "" },
      detectOrder: async () => null,
      generateReply: async () => "আসসালামু আলাইকুম!",
      recordDiagnostic: async (status) => {
        recordedDiagnostics.push(status);
      },
    },
  );

  assert.equal(failDiagResult.aiRepliesSent.length, 0);
  assert.ok(
    failDiagResult.aiDiagnostic?.includes("WHATSAPP_PHONE_NUMBER_ID"),
  );
  assert.equal(recordedDiagnostics[0], failDiagResult.aiDiagnostic);
});

test("WhatsApp Zero-Disk Media Vault: trigger detection, Meta streaming upload, and webhook auto-delivery", async () => {
  // 1) Intent detection & file validation
  assert.equal(detectMediaAutoSendIntent("আসল ছবি দেখতে চাই"), "photo");
  assert.equal(detectMediaAutoSendIntent("ডিভাইসের ডেমো ভিডিও দিন"), "video");
  assert.equal(
    detectMediaAutoSendIntent("Please send photo and demo video"),
    "both",
  );
  assert.equal(detectMediaAutoSendIntent("দাম কত?"), "none");

  assert.equal(validateMediaUploadFile("image/jpeg", 1024 * 500).ok, true);
  assert.equal(validateMediaUploadFile("image/jpeg", 6 * 1024 * 1024).ok, false);
  assert.equal(validateMediaUploadFile("video/mp4", 10 * 1024 * 1024).ok, true);
  assert.equal(validateMediaUploadFile("video/mp4", 20 * 1024 * 1024).ok, false);
  assert.equal(validateMediaUploadFile("application/pdf", 1024).ok, false);

  const thirtyDaysAgo = new Date(Date.now() - 26 * 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  assert.equal(isMetaMediaStale(thirtyDaysAgo), true);
  assert.equal(isMetaMediaStale(twoDaysAgo), false);

  const followUp = buildMediaFollowUpBanglaReply(["image", "video"]);
  assert.ok(followUp.includes("AYAT Premium Hearing Aid"));
  for (const banned of ["ভাইয়া", "ভাইয়া", "আপু", "ভাই", "স্যার", "ম্যাডাম"]) {
    assert.ok(!followUp.includes(banned), `Unexpected honorific: ${banned}`);
  }

  // 2) Zero-disk uploadMediaToWhatsAppCloud streams FormData directly to Meta /media
  let uploadCallUrl = "";
  let uploadAuthHeader = "";
  let uploadBodyIsFormData = false;
  const uploadResult = await uploadMediaToWhatsAppCloud({
    buffer: new Uint8Array([1, 2, 3, 4]),
    mimeType: "image/jpeg",
    fileName: "device-box.jpg",
    phoneNumberId: "1122334455",
    accessToken: "wa_secret_token",
    fetchFn: (async (url, init) => {
      uploadCallUrl = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      uploadAuthHeader = headers?.Authorization ?? "";
      uploadBodyIsFormData = init?.body instanceof FormData;
      return new Response(JSON.stringify({ id: "meta_media_998877" }), {
        status: 200,
      });
    }) as typeof fetch,
  });

  assert.equal(uploadResult.ok, true);
  if (uploadResult.ok) {
    assert.equal(uploadResult.mediaId, "meta_media_998877");
  }
  assert.equal(
    uploadCallUrl,
    "https://graph.facebook.com/v21.0/1122334455/media",
  );
  assert.equal(uploadAuthHeader, "Bearer wa_secret_token");
  assert.equal(uploadBodyIsFormData, true);

  // 3) sendWhatsAppMediaMessage sends meta_media_id payload without disk URLs
  const sentPayloads: Array<Record<string, unknown>> = [];
  const directMediaRes = await sendWhatsAppMediaMessage({
    to: "8801711223344",
    mediaType: "image",
    metaMediaId: "meta_media_998877",
    caption: "AYAT Premium Hearing Aid আসল বক্স",
    phoneNumberId: "1122334455",
    accessToken: "wa_secret_token",
    fetchFn: (async (_url, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ messages: [{ id: "wamid.out.media.1" }] }),
        { status: 200 },
      );
    }) as typeof fetch,
  });

  assert.equal(directMediaRes.ok, true);
  assert.deepEqual(sentPayloads[0]?.image, {
    id: "meta_media_998877",
    caption: "AYAT Premium Hearing Aid আসল বক্স",
  });

  // 4) Webhook auto-delivery sends matching photo & video from vault + follow-up text
  const { store, messagesList } = createInMemoryWhatsAppStore([SAMPLE_PRODUCT]);
  const { ordersStore } = createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  const mockVaultItems: WhatsappMediaRow[] = [
    {
      id: 1,
      title: "আসল ছবি",
      media_type: "image",
      source_url: null,
      mime_type: "image/jpeg",
      caption: "AYAT Premium Hearing Aid — আসল বক্স ও ডিভাইস",
      meta_media_id: "meta_img_001",
      meta_media_uploaded_at: new Date(),
      auto_send_trigger: "photo",
      sort_order: 1,
      created_at: new Date(),
    },
    {
      id: 2,
      title: "ডেমো ভিডিও",
      media_type: "video",
      source_url: null,
      mime_type: "video/mp4",
      caption: null,
      meta_media_id: "meta_vid_002",
      meta_media_uploaded_at: new Date(),
      auto_send_trigger: "video",
      sort_order: 2,
      created_at: new Date(),
    },
    {
      id: 3,
      title: "অন্য ম্যানুয়াল ছবি",
      media_type: "image",
      source_url: null,
      mime_type: "image/png",
      caption: null,
      meta_media_id: "meta_img_manual",
      meta_media_uploaded_at: new Date(),
      auto_send_trigger: "none",
      sort_order: 3,
      created_at: new Date(),
    },
  ];

  const storeWithMedia: WhatsAppStore = {
    ...store,
    listAutoSendMedia: async () => mockVaultItems,
  };

  const sentMediaArgs: Array<{ mediaType: string; metaMediaId: string | null | undefined }> = [];
  const sentTextArgs: string[] = [];

  const autoMediaResult = await processWhatsAppWebhookPost(
    {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: "8801755667788", profile: { name: "Karim" } }],
                messages: [
                  {
                    id: "wamid.in.media.req.1",
                    from: "8801755667788",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "ভাইয়া আসল ছবি ও ডেমো ভিডিও দিন তো" },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      store: storeWithMedia,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: true,
      whatsappConfig: {
        phoneNumberId: "1122334455",
        accessToken: "wa_secret_token",
      },
      extractOrderDetails: async () => ({
        customerName: null,
        phone: null,
        fullAddress: null,
        allThreePresent: false,
        missingFields: [],
        model: "none",
      }),
      sendWhatsAppMedia: async (params) => {
        sentMediaArgs.push({
          mediaType: params.mediaType,
          metaMediaId: params.metaMediaId,
        });
        return {
          ok: true,
          waMessageId: `wamid.out.auto.${sentMediaArgs.length}`,
        };
      },
      sendWhatsAppReply: async (params) => {
        sentTextArgs.push(params.body);
        return { ok: true, waMessageId: "wamid.out.auto.followup" };
      },
    },
  );

  assert.equal(sentMediaArgs.length, 2);
  assert.deepEqual(sentMediaArgs, [
    { mediaType: "image", metaMediaId: "meta_img_001" },
    { mediaType: "video", metaMediaId: "meta_vid_002" },
  ]);
  assert.equal(autoMediaResult.aiRepliesSent.length, 1);
  assert.equal(sentTextArgs.length, 1);
  assert.ok(sentTextArgs[0]?.includes("আসল ছবি ও ডেমো ভিডিও"));
  assert.ok(
    messagesList.some((m) => m.body.includes("[MEDIA:IMAGE] আসল ছবি")),
  );
  assert.ok(
    messagesList.some((m) => m.body.includes("[MEDIA:VIDEO] ডেমো ভিডিও")),
  );
});

test("4-Step Consultative Sales Funnel: Welcome -> Problem Discovery -> Empathetic Presentation -> Order Collection -> Manual Confirmation + Objection Q&A", async () => {
  const { store, conversations, messagesList } = createInMemoryWhatsAppStore([
    SAMPLE_PRODUCT,
  ]);
  const { ordersStore, ordersById } =
    createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  // Verify zero honorifics, zero Warranty wording, and zero ** markdown across all funnel templates
  const funnelTemplates = [
    FUNNEL_STAGE_1_WELCOME,
    FUNNEL_STAGE_2_PROBLEM_SELF,
    FUNNEL_STAGE_2_PROBLEM_FAMILY,
    buildFunnelStage3Presentation("self"),
    buildFunnelStage3Presentation("family"),
    FUNNEL_STAGE_4_COLLECT_ORDER,
  ];
  for (const tpl of funnelTemplates) {
    assert.ok(
      !/(^|[\s,।!?;:"'()])(?:ভাইয়া|ভাইয়া|ভাই|আপু|স্যার|ম্যাডাম)(?=$|[\s,।!?;:"'().])/.test(
        tpl,
      ),
    );
    assert.ok(!/J-886|warranty|ওয়ারেন্টি|ওয়ারেন্টি/i.test(tpl));
    assert.ok(!tpl.includes("**"));
  }

  const sentReplies: string[] = [];
  let replyCounter = 0;

  const sendWebhookTurn = async (
    waPhone: string,
    msgId: string,
    text: string,
    overrideGenerateReply?: typeof generateBanglaWhatsAppAutoReply,
  ) =>
    processWhatsAppWebhookPost(
      {
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                value: {
                  contacts: [{ wa_id: waPhone, profile: { name: "Test User" } }],
                  messages: [
                    {
                      id: msgId,
                      from: waPhone,
                      timestamp: String(Math.floor(Date.now() / 1000) + replyCounter),
                      type: "text",
                      text: { body: text },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      {
        store,
        ordersStore,
        geminiApiKey: "fake_gemini_key",
        aiAutoReplyEnabled: true,
        whatsappConfig: { phoneNumberId: "99887766", accessToken: "wa_tok" },
        extractOrderDetails: (params) =>
          extractOrderContactDetails({ ...params, apiKey: "" }),
        generateReply: overrideGenerateReply,
        sendWhatsAppReply: async (params) => {
          replyCounter += 1;
          sentReplies.push(params.body);
          return { ok: true, waMessageId: `wamid.out.funnel.${replyCounter}` };
        },
      },
    );

  // --- Family Flow: Stage 1 -> Stage 2 (Family) -> Stage 3 (Family) -> Objection Q&A -> Stage 4 -> Stage 5 ---
  const familyPhone = "8801710000111";

  // Turn 1: Greeting -> Stage 1 Welcome
  await sendWebhookTurn(familyPhone, "wamid.f.1", "আসসালামু আলাইকুম");
  assert.equal(sentReplies[0], FUNNEL_STAGE_1_WELCOME);

  // Turn 2: For Father -> Stage 2 Problem Discovery (Family adaptation: "উনি")
  await sendWebhookTurn(familyPhone, "wamid.f.2", "বাবার জন্য নিতে চাচ্ছি");
  assert.equal(sentReplies[1], FUNNEL_STAGE_2_PROBLEM_FAMILY);
  assert.ok(sentReplies[1]?.includes("উনি সাধারণত কী ধরনের সমস্যা অনুভব করেন?"));

  // Turn 3: Describes hearing problem (including "কম শুনেন") -> Stage 3 Empathetic Presentation ("উনার")
  await sendWebhookTurn(
    familyPhone,
    "wamid.f.3",
    "উনি কানে কম শুনেন এবং টিভির সাউন্ড বেশি দিয়ে শুনতে হয়",
  );
  assert.equal(sentReplies[2], buildFunnelStage3Presentation("family"));
  assert.ok(sentReplies[2]?.includes("উনার সমস্যার কথা বুঝতে পারছি। ❤️"));
  assert.ok(sentReplies[2]?.includes("২,৪৯০ টাকা"));
  assert.ok(sentReplies[2]?.includes("৩ মাসের Replacement Guarantee"));
  assert.ok(sentReplies[2]?.includes("অর্ডার করতে আগ্রহী?"));

  // Turn 4: Customer asks a battery objection before ordering -> goes to Gemini Q&A (never pushy CTAs)
  let capturedGeminiBody = "";
  const mockGeminiQAFetch = (async (_url, init) => {
    capturedGeminiBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "জি, মাত্র ২ ঘণ্টায় ফুল চার্জ হলে একবার চার্জে সর্বোচ্চ ৫০ ঘণ্টা পর্যন্ত অনায়াসে ব্যবহার করা যায়।",
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  await sendWebhookTurn(
    familyPhone,
    "wamid.f.4",
    "চার্জ কতক্ষণ থাকে?",
    (params) =>
      generateBanglaWhatsAppAutoReply({
        ...params,
        fetchFn: mockGeminiQAFetch,
      }),
  );

  const parsedGeminiBody = JSON.parse(capturedGeminiBody) as {
    generationConfig?: {
      maxOutputTokens?: number;
      thinkingConfig?: { thinkingBudget?: number };
    };
    system_instruction?: { parts?: Array<{ text?: string }> };
  };
  assert.equal(parsedGeminiBody.generationConfig?.maxOutputTokens, 650);
  assert.equal(parsedGeminiBody.generationConfig?.thinkingConfig?.thinkingBudget, 0);
  const sysText = parsedGeminiBody.system_instruction?.parts?.[0]?.text ?? "";
  assert.ok(sysText.includes("4-STEP CONSULTATIVE SALES FUNNEL"));
  assert.ok(sysText.includes("NEVER append pushy CTAs"));
  assert.ok(sentReplies[3]?.includes("৫০ ঘণ্টা"));
  assert.ok(!sentReplies[3]?.includes("অর্ডার করতে আপনার নাম"));
  assert.ok(!sentReplies[3]?.includes("কল করুন 01402038494"));

  // Turn 5: Customer confirms interest -> Stage 4 Collect Order Info
  await sendWebhookTurn(familyPhone, "wamid.f.5", "হ্যাঁ, অর্ডার করতে আগ্রহী");
  assert.equal(sentReplies[4], FUNNEL_STAGE_4_COLLECT_ORDER);

  // Turn 6: Customer shares Name, Phone, Address -> Stage 5 Exact Manual Order Confirmation (NO auto DB order)
  const stage5Res = await sendWebhookTurn(
    familyPhone,
    "wamid.f.6",
    "নাম: মো. কামাল হোসেন\nমোবাইল: 01710000111\nঠিকানা: উত্তরা সেক্টর ৭, ঢাকা",
  );
  assert.equal(sentReplies[5], EXACT_ORDER_CONFIRMED_REPLY);
  assert.equal(stage5Res.autoOrdersCreated.length, 0);
  assert.equal(ordersById.size, 0);
  assert.equal(conversations.get(familyPhone)?.customer_name, "মো. কামাল হোসেন");
  assert.equal(conversations.get(familyPhone)?.status, "open");

  // --- Self Flow: Stage 2 (Self) -> Stage 3 (Self "আপনার") ---
  const selfPhone = "8801810000222";
  await sendWebhookTurn(selfPhone, "wamid.s.1", "Hello");
  assert.equal(sentReplies[6], FUNNEL_STAGE_1_WELCOME);
  await sendWebhookTurn(selfPhone, "wamid.s.2", "নিজের জন্য");
  assert.equal(sentReplies[7], FUNNEL_STAGE_2_PROBLEM_SELF);
  await sendWebhookTurn(selfPhone, "wamid.s.3", "দূরের কথা অস্পষ্ট লাগে");
  assert.equal(sentReplies[8], buildFunnelStage3Presentation("self"));
  assert.ok(sentReplies[8]?.includes("আপনার সমস্যার কথা বুঝতে পারছি। ❤️"));

  // --- Direct-Intent Shortcut in Message 1: price question routes to Gemini Q&A directly ---
  const directPhone = "8801910000333";
  let directPromptSeen = "";
  const directRes = await generateBanglaWhatsAppAutoReplyWithStatus({
    messages: [
      {
        direction: "inbound",
        body: "দাম কত?",
        createdAt: new Date(),
      },
    ],
    customerNameHint: null,
    availableProducts: [SAMPLE_PRODUCT],
    existingOrderNumber: null,
    apiKey: "fake_gemini_key",
    fetchFn: (async (_url, init) => {
      directPromptSeen = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "AYAT Premium Hearing Aid-এর অফার মূল্য ২,৪৯০ টাকা এবং সারা বাংলাদেশে ডেলিভারি সম্পূর্ণ ফ্রি। Hearing Aid-টি কি নিজের জন্য নাকি পরিবারের কারো জন্য নিতে চাচ্ছেন?",
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch,
  });
  assert.equal(directRes.ok, true);
  assert.ok(directPromptSeen.includes("DIRECT-INTENT SHORTCUT"));

  await sendWebhookTurn(
    directPhone,
    "wamid.d.1",
    "দাম কত?",
    async () =>
      "AYAT Premium Hearing Aid-এর অফার মূল্য ২,৪৯০ টাকা। Hearing Aid-টি নিজের জন্য নাকি পরিবারের কারো জন্য নিতে চাচ্ছেন?",
  );
  assert.ok(sentReplies[9]?.includes("২,৪৯০ টাকা"));
  assert.ok(sentReplies[9]?.includes("নিজের জন্য নাকি পরিবারের কারো জন্য"));

  // Following Direct-Intent invitation, replying "মায়ের জন্য" picks up cleanly at Stage 2!
  await sendWebhookTurn(directPhone, "wamid.d.2", "মায়ের জন্য");
  assert.equal(sentReplies[10], FUNNEL_STAGE_2_PROBLEM_FAMILY);
  assert.ok(messagesList.length > 0);
});
