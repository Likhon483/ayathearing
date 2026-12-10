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
  WhatsappMessageRow,
} from "../db/schema";
import {
  dispatchMetaOutboxById,
  type OutboxRecordSnapshot,
  type OutboxRepository,
  PROCESSING_LEASE_PREFIX,
} from "../lib/meta/capi";
import type { OrdersStore } from "../lib/orders";
import { detectConfirmedWhatsAppOrder } from "../lib/whatsapp/ai-detector";
import {
  generateBanglaWhatsAppAutoReply,
  OFFICIAL_BRAND_PRODUCT_NAME,
  OFFICIAL_SUPPORT_PHONE,
  sanitizeAiBrandOutput,
} from "../lib/whatsapp/ai-reply";
import { sendWhatsAppTextMessage } from "../lib/whatsapp/client";
import {
  callGeminiWithFallback,
  GEMINI_MODELS_PRIORITY_CHAIN,
} from "../lib/whatsapp/gemini-client";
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
          wa_phone: input.waPhone,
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
      return slug === product.slug ? product : null;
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
  slug: "j-886",
  name: "J-886 রিচার্জেবল হিয়ারিং ডিভাইস",
  subtitle: "৩ মাসের রিপ্লেসমেন্ট ওয়ারেন্টি",
  offer_price: 2490,
  regular_price: 3600,
  delivery_charge: 0,
  warranty_text: "৩ মাসের রিপ্লেসমেন্ট ওয়ারেন্টি",
  delivery_time_text: "২–৪ কর্মদিবস",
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

test("Webhook captures ctwa_clid referral, enforces wa_message_id idempotency, auto-creates order, and dispatches chat CAPI", async () => {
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
              contacts: [
                {
                  wa_id: "8801711223344",
                  profile: { name: "Rafiqul Islam" },
                },
              ],
              messages: [
                {
                  id: "wamid.HBgNODgwMTcxMTIyMzM0NBUCABIYFjNFQjA=",
                  from: "8801711223344",
                  timestamp: "1796889600",
                  type: "text",
                  text: {
                    body: "আমি J-886 ১টা অর্ডার কনফার্ম করছি। নাম রফিকুল ইসলাম, ফোন 01711223344, ঠিকানা মিরপুর ১০, ঢাকা।",
                  },
                  referral: {
                    source_id: "ad_99887766",
                    headline: "J-886 Rechargeable Hearing Aid",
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

  let aiCalls = 0;
  const mockGeminiFetch = (async () => {
    aiCalls += 1;
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    confirmed: true,
                    customer_name: "রফিকুল ইসলাম",
                    phone: "01711223344",
                    full_address: "মিরপুর ১০, ঢাকা",
                    product_slug: "j-886",
                    quantity: 1,
                    note: "Customer confirmed via WhatsApp",
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const firstRun = await processWhatsAppWebhookPost(inboundPayload, {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: false,
    detectOrder: (params) =>
      detectConfirmedWhatsAppOrder({
        ...params,
        fetchFn: mockGeminiFetch,
      }),
    dispatchOutbox: (outboxId) =>
      dispatchMetaOutboxById(outboxId, {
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
      }),
    notifyTelegram: async () => undefined,
  });

  assert.equal(firstRun.messagesInserted, 1);
  assert.equal(firstRun.autoOrdersCreated.length, 1);
  assert.equal(aiCalls, 1);

  const firstCreatedOrder = firstRun.autoOrdersCreated[0];
  assert.ok(firstCreatedOrder);

  const conv = conversations.get("8801711223344");
  assert.ok(conv);
  assert.equal(conv.ctwa_clid, "ctwa_clid_live_xyz_123");
  assert.equal(conv.ad_id, "ad_99887766");
  assert.equal(conv.headline, "J-886 Rechargeable Hearing Aid");
  assert.equal(conv.status, "ordered");
  assert.equal(conv.auto_order_id, firstCreatedOrder.orderId);

  const savedOrder = ordersById.get(firstCreatedOrder.orderId);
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
  assert.equal(firstSentEvent.action_source, "chat");
  assert.equal(firstSentEvent.messaging_channel, "whatsapp");
  assert.equal(firstSentEvent.user_data.ctwa_clid, "ctwa_clid_live_xyz_123");
  assert.equal(firstSentEvent.custom_data.currency, "BDT");
  assert.equal(firstSentEvent.custom_data.value, 2490);
  assert.equal(Array.from(outboxRows.values())[0]?.status, "sent");

  // Re-delivering identical wa_message_id must be skipped cleanly (no duplicate message or order)
  const duplicateRun = await processWhatsAppWebhookPost(inboundPayload, {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: false,
    detectOrder: (params) =>
      detectConfirmedWhatsAppOrder({
        ...params,
        fetchFn: mockGeminiFetch,
      }),
    dispatchOutbox: async () => true,
    notifyTelegram: async () => undefined,
  });

  assert.equal(duplicateRun.messagesInserted, 0);
  assert.equal(duplicateRun.duplicatesSkipped, 1);
  assert.equal(duplicateRun.autoOrdersCreated.length, 0);
  assert.equal(messagesList.length, 1);
  assert.equal(ordersById.size, 1);
  assert.equal(aiCalls, 1);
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
  assert.ok(geminiPrompts[0]?.includes("৳২,৪৯০"));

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

test("Confirmed AI auto-order dispatches WhatsApp confirmation message with Order ID and BDT total", async () => {
  const { store, messagesList } = createInMemoryWhatsAppStore([SAMPLE_PRODUCT]);
  const { ordersStore, outboxRepo } =
    createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  const sentBodies: string[] = [];

  const confirmPayload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [
                { wa_id: "8801911223344", profile: { name: "Nadia Rahman" } },
              ],
              messages: [
                {
                  id: "wamid.in.confirm.1",
                  from: "8801911223344",
                  timestamp: "1796891000",
                  type: "text",
                  text: {
                    body: "অর্ডার কনফার্ম করুন। নাম নাদিয়া রহমান, ফোন 01911223344, ঠিকানা ধানমন্ডি ১৫, ঢাকা।",
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const result = await processWhatsAppWebhookPost(confirmPayload, {
    store,
    ordersStore,
    geminiApiKey: "fake_gemini_key",
    aiAutoReplyEnabled: true,
    whatsappConfig: {
      phoneNumberId: "9988776655",
      accessToken: "wa_cloud_token_123",
    },
    detectOrder: async () => ({
      customerName: "নাদিয়া রহমান",
      phone: "01911223344",
      fullAddress: "ধানমন্ডি ১৫, ঢাকা",
      productSlug: "j-886",
      quantity: 1,
      note: null,
    }),
    sendWhatsAppReply: async (params) => {
      sentBodies.push(params.body);
      return { ok: true, waMessageId: "wamid.out.confirm.1" };
    },
    dispatchOutbox: (outboxId) =>
      dispatchMetaOutboxById(outboxId, {
        deps: {
          repo: outboxRepo,
          metaConfig: () => ({
            pixelId: "995821043491615",
            accessToken: "mock_token",
            testEventCode: "",
          }),
          fetchFn: (async () =>
            new Response(JSON.stringify({ events_received: 1 }), {
              status: 200,
            })) as typeof fetch,
        },
      }),
    notifyTelegram: async () => undefined,
  });

  assert.equal(result.autoOrdersCreated.length, 1);
  assert.equal(result.aiRepliesSent.length, 1);
  assert.equal(sentBodies.length, 1);
  const createdOrder = result.autoOrdersCreated[0]!;
  assert.ok(sentBodies[0]!.includes(createdOrder.orderNumber));
  assert.ok(sentBodies[0]!.includes("২,৪৯০"));
  assert.equal(messagesList[1]?.sender_type, "ai");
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

test("Master brand protection filter removes legacy model numbers/warranty and gates unconfirmed orders", async () => {
  const sanitized = sanitizeAiBrandOutput(
    "আমাদের J-886 ডিভাইসে ৩ মাসের ওয়ারেন্টি আছে। কল করুন ০১৪০২০৩৮৪৯৪ বা 01402-038494।",
  );
  assert.ok(!sanitized.includes("J-886"));
  assert.ok(sanitized.includes(OFFICIAL_BRAND_PRODUCT_NAME));
  assert.ok(!sanitized.includes("ওয়ারেন্টি"));
  assert.ok(sanitized.includes("Replacement Guarantee"));
  assert.ok(sanitized.includes("01402038494"));
  assert.ok(!sanitized.includes("০১৪০২০৩৮৪৯৪"));

  const { store, conversations, messagesList } = createInMemoryWhatsAppStore([
    SAMPLE_PRODUCT,
  ]);
  const { ordersStore, ordersById } =
    createInMemoryOrderAndOutboxStores(SAMPLE_PRODUCT);

  // Step 4: Customer shares Name, Address, Phone WITHOUT explicit confirmation yet
  const detailsWithoutConfirmPayload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: "wamid.in.details.only",
                  from: "8801722334455",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: {
                    body: "নাম: সোহেল আহমেদ, ঠিকানা: উত্তরা সেক্টর ৭, ঢাকা, মোবাইল: 01722334455",
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  // Mock Gemini returning confirmed=false because customer hasn't answered summary confirmation yet
  const detectorFetchNotConfirmed = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    confirmed: false,
                    customer_name: "সোহেল আহমেদ",
                    phone: "01722334455",
                    full_address: "উত্তরা সেক্টর ৭, ঢাকা",
                    product_slug: "j-886",
                    quantity: 1,
                    note: null,
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    )) as typeof fetch;

  const sentReplies: string[] = [];
  const step4Result = await processWhatsAppWebhookPost(
    detailsWithoutConfirmPayload,
    {
      store,
      ordersStore,
      geminiApiKey: "fake_gemini_key",
      aiAutoReplyEnabled: true,
      whatsappConfig: {
        phoneNumberId: "9988776655",
        accessToken: "wa_cloud_token_123",
      },
      detectOrder: (params) =>
        detectConfirmedWhatsAppOrder({
          ...params,
          fetchFn: detectorFetchNotConfirmed,
        }),
      generateReply: async () =>
        "অর্ডার সারাংশ: AYAT Premium Hearing Aid (১টি), মূল্য ৳২,৪৯০, ফ্রি ডেলিভারি (২–৪ দিন), ক্যাশ অন ডেলিভারি। আপনার অর্ডারটি কি নিশ্চিত করবেন?",
      sendWhatsAppReply: async (params) => {
        sentReplies.push(params.body);
        return { ok: true, waMessageId: `wamid.out.gate.${sentReplies.length}` };
      },
    },
  );

  // Order must NOT be created yet before explicit confirmation
  assert.equal(step4Result.autoOrdersCreated.length, 0);
  assert.equal(ordersById.size, 0);
  assert.equal(conversations.get("8801722334455")?.auto_order_id, null);
  assert.equal(sentReplies.length, 1);
  assert.ok(sentReplies[0]?.includes("আপনার অর্ডারটি কি নিশ্চিত করবেন?"));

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
