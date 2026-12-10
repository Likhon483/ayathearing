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
      if (existing.status === "closed") {
        existing.status = "open";
      }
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
          offer_price: p.offer_price,
          max_qty: p.max_qty,
        }));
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
    const json = (await signedRes.json()) as { received: boolean };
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
