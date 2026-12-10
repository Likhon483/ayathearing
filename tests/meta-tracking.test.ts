import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import vm from "node:vm";
import { NextRequest } from "next/server";
import {
  GET as getCronRetry,
  POST as postCronRetry,
} from "../app/api/cron/retry-meta/route";
import { GET as getConnectorScript } from "../app/ayat-connect.js/route";
import { getPool } from "../db";
import type { OrderRow, ProductRow } from "../db/schema";
import { hasConfirmedAttribution } from "../lib/admin-orders";
import {
  buildMetaPurchasePayload,
  dispatchMetaOutboxById,
  type OutboxRecordSnapshot,
  type OutboxRepository,
  PROCESSING_LEASE_PREFIX,
  retryPendingMetaEvents,
  sanitizeOutboxErrorForUi,
} from "../lib/meta/capi";
import {
  createAdminOrder,
  createCodOrder,
  OrderServiceError,
  type OrdersStore,
} from "../lib/orders";
import {
  createAdminOrderSchema,
  createOrderSchema,
  normalizeBdPhone,
  toMetaBdPhone,
} from "../lib/validation";

test.after(async () => {
  await getPool().end().catch(() => undefined);
});

function createInMemoryOutboxRepo(initialRows: OutboxRecordSnapshot[]): {
  repo: OutboxRepository;
  rows: Map<number, OutboxRecordSnapshot & { sent_at: Date | null }>;
} {
  const rows = new Map<number, OutboxRecordSnapshot & { sent_at: Date | null }>();
  for (const row of initialRows) {
    rows.set(row.id, { ...row, sent_at: null });
  }

  const repo: OutboxRepository = {
    async claimForProcessing(outboxId, nowIso, leaseUntilIso, maxAttempts) {
      const row = rows.get(outboxId);
      if (!row) {
        return { claimed: false, currentStatus: null };
      }

      if (row.status !== "pending" && row.status !== "failed") {
        return { claimed: false, currentStatus: row.status };
      }

      if (typeof maxAttempts === "number" && row.attempts >= maxAttempts) {
        return { claimed: false, currentStatus: row.status };
      }

      const nowMarker = `${PROCESSING_LEASE_PREFIX}${nowIso}`;
      if (
        row.last_error &&
        row.last_error.startsWith(PROCESSING_LEASE_PREFIX) &&
        row.last_error >= nowMarker
      ) {
        return { claimed: false, currentStatus: row.status };
      }

      row.attempts += 1;
      row.last_error = `${PROCESSING_LEASE_PREFIX}${leaseUntilIso}`;
      return {
        claimed: true,
        row: {
          id: row.id,
          event_id: row.event_id,
          payload_json: row.payload_json,
          status: row.status,
          attempts: row.attempts,
          last_error: row.last_error,
        },
      };
    },

    async markSent(outboxId, sentAt) {
      const row = rows.get(outboxId);
      if (!row) return;
      row.status = "sent";
      row.last_error = null;
      row.sent_at = sentAt;
    },

    async markFailed(outboxId, errorMessage) {
      const row = rows.get(outboxId);
      if (!row) return;
      row.status = "failed";
      row.last_error = errorMessage;
    },

    async listRetryCandidates(limit, nowIso, maxAttempts) {
      const nowMarker = `${PROCESSING_LEASE_PREFIX}${nowIso}`;
      const candidates: number[] = [];
      for (const row of rows.values()) {
        if (row.status !== "pending" && row.status !== "failed") continue;
        if (row.attempts >= maxAttempts) continue;
        if (
          row.last_error &&
          row.last_error.startsWith(PROCESSING_LEASE_PREFIX) &&
          row.last_error >= nowMarker
        ) {
          continue;
        }
        candidates.push(row.id);
        if (candidates.length >= limit) break;
      }
      return candidates;
    },
  };

  return { repo, rows };
}

test("3-field COD validation defaults district, upazila, and quantity cleanly", () => {
  const parsed = createOrderSchema.safeParse({
    product_slug: "j-886",
    customer_name: "করিম উদ্দিন",
    phone: "+880১৭১২-৩৪৫৬৭৮",
    full_address: "মিরপুর ১০, রোড ৪, ঢাকা",
  });

  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.data.district, "");
  assert.equal(parsed.data.upazila, "");
  assert.equal(parsed.data.quantity, 1);
  assert.equal(normalizeBdPhone(parsed.data.phone), "01712345678");
  assert.equal(toMetaBdPhone("01712345678"), "8801712345678");
});

test("buildMetaPurchasePayload hashes 8801XXXXXXXXX phone and preserves event_id + BDT value", () => {
  const payload = buildMetaPurchasePayload({
    eventId: "evt_test_12345",
    eventTimeUnix: 1733800000,
    eventSourceUrl: "https://ayathearingcare.com/",
    phone: "01712345678",
    clientIp: "103.10.20.30",
    userAgent: "Mozilla/5.0",
    fbp: "fb.1.1700000000.12345",
    fbc: "fb.1.1700000000.abcde",
    value: 4980,
    productSlug: "j-886",
    quantity: 2,
  });

  const expectedHash = crypto
    .createHash("sha256")
    .update("8801712345678")
    .digest("hex");

  assert.equal(payload.event_name, "Purchase");
  assert.equal(payload.event_id, "evt_test_12345");
  assert.deepEqual(payload.user_data.ph, [expectedHash]);
  assert.equal(payload.user_data.fbp, "fb.1.1700000000.12345");
  assert.equal(payload.user_data.fbc, "fb.1.1700000000.abcde");
  assert.equal(payload.user_data.client_ip_address, "103.10.20.30");
  assert.equal(payload.user_data.client_user_agent, "Mozilla/5.0");
  assert.equal(payload.custom_data.currency, "BDT");
  assert.equal(payload.custom_data.value, 4980);
  assert.deepEqual(payload.custom_data.content_ids, ["j-886"]);
  assert.equal(payload.custom_data.num_items, 2);
});

test("atomic outbox claim prevents concurrent duplicate CAPI dispatches", async () => {
  const payload = buildMetaPurchasePayload({
    eventId: "evt_concurrent_001",
    eventTimeUnix: 1733800000,
    phone: "01712345678",
    value: 2490,
    productSlug: "j-886",
    quantity: 1,
  });

  const { repo, rows } = createInMemoryOutboxRepo([
    {
      id: 101,
      event_id: "evt_concurrent_001",
      payload_json: JSON.stringify(payload),
      status: "pending",
      attempts: 0,
      last_error: null,
    },
  ]);

  let fetchCalls = 0;
  const slowFetch: typeof fetch = async () => {
    fetchCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
  };

  const results = await Promise.all([
    dispatchMetaOutboxById(101, {
      deps: {
        repo,
        fetchFn: slowFetch,
        metaConfig: () => ({
          pixelId: "995821043491615",
          accessToken: "test-token",
          testEventCode: "",
        }),
      },
    }),
    dispatchMetaOutboxById(101, {
      deps: {
        repo,
        fetchFn: slowFetch,
        metaConfig: () => ({
          pixelId: "995821043491615",
          accessToken: "test-token",
          testEventCode: "",
        }),
      },
    }),
    dispatchMetaOutboxById(101, {
      deps: {
        repo,
        fetchFn: slowFetch,
        metaConfig: () => ({
          pixelId: "995821043491615",
          accessToken: "test-token",
          testEventCode: "",
        }),
      },
    }),
  ]);

  assert.equal(fetchCalls, 1);
  assert.equal(results[0], true);
  assert.equal(rows.get(101)?.status, "sent");
  assert.equal(rows.get(101)?.attempts, 1);
  assert.equal(rows.get(101)?.last_error, null);
});

test("CAPI failure marks failed and retryPendingMetaEvents reuses original event_id", async () => {
  const payload = buildMetaPurchasePayload({
    eventId: "evt_retry_999",
    eventTimeUnix: 1733800000,
    phone: "01812345678",
    value: 2490,
    productSlug: "j-886",
    quantity: 1,
  });

  const { repo, rows } = createInMemoryOutboxRepo([
    {
      id: 202,
      event_id: "evt_retry_999",
      payload_json: JSON.stringify(payload),
      status: "pending",
      attempts: 0,
      last_error: null,
    },
    {
      id: 203,
      event_id: "evt_active_lease",
      payload_json: JSON.stringify(payload),
      status: "pending",
      attempts: 1,
      last_error: `${PROCESSING_LEASE_PREFIX}${new Date(Date.now() + 30_000).toISOString()}`,
    },
  ]);

  const sentBodies: Array<{ data: Array<{ event_id: string }> }> = [];
  let shouldFail = true;

  const mockFetch: typeof fetch = async (_url, init) => {
    sentBodies.push(JSON.parse(String(init?.body)) as { data: Array<{ event_id: string }> });
    if (shouldFail) {
      return new Response("Meta Internal Error", { status: 500 });
    }
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
  };

  const deps = {
    repo,
    fetchFn: mockFetch,
    metaConfig: () => ({
      pixelId: "995821043491615",
      accessToken: "test-token",
      testEventCode: "TEST12345",
    }),
  };

  const firstAttempt = await dispatchMetaOutboxById(202, { deps });
  assert.equal(firstAttempt, false);
  assert.equal(rows.get(202)?.status, "failed");
  assert.equal(rows.get(202)?.attempts, 1);
  assert.match(rows.get(202)?.last_error ?? "", /Meta HTTP 500/);

  shouldFail = false;
  const retryStats = await retryPendingMetaEvents(25, deps);
  assert.equal(retryStats.processed, 1); // 203 skipped due to active lease
  assert.equal(retryStats.sent, 1);
  assert.equal(retryStats.failed, 0);
  assert.equal(rows.get(202)?.status, "sent");
  assert.equal(rows.get(202)?.attempts, 2);
  assert.equal(rows.get(202)?.last_error, null);
  assert.equal(sentBodies.length, 2);
  assert.equal(sentBodies[0]?.data[0]?.event_id, "evt_retry_999");
  assert.equal(sentBodies[1]?.data[0]?.event_id, "evt_retry_999");
  assert.equal(
    sanitizeOutboxErrorForUi(rows.get(203)?.last_error),
    "Dispatch in progress...",
  );
});

test("ayat-connect.js enforces browser deduplication, server event_id, and server quantity", async () => {
  const req = new NextRequest("https://app.ayathearingcare.com/ayat-connect.js");
  const res = await getConnectorScript(req);
  const scriptCode = await res.text();

  assert.equal(res.status, 200);
  assert.match(scriptCode, /!data\.deduplicated/);
  assert.match(scriptCode, /Number\(data\.quantity\)/);
  assert.match(scriptCode, /eventID:\s*serverEventId/);

  async function runSubmitScenario(serverResponse: {
    status: number;
    body: Record<string, unknown>;
  }) {
    const fbqCalls: unknown[][] = [];
    const domListeners: Record<string, Array<(ev: unknown) => void>> = {};
    const formListeners: Record<string, Array<(ev: unknown) => void>> = {};
    const storage = new Map<string, string>();

    const makeInput = (name: string, value: string) => ({
      name,
      value,
      focus() {},
      getAttribute() {
        return null;
      },
      setAttribute() {},
      addEventListener() {},
    });

    const inputs: Record<string, ReturnType<typeof makeInput>> = {
      customer_name: makeInput("customer_name", "আব্দুল করিম"),
      phone: makeInput("phone", "01712345678"),
      full_address: makeInput("full_address", "মিরপুর ১০, ঢাকা"),
      quantity: makeInput("quantity", "2"),
      honeypot: makeInput("honeypot", ""),
    };

    const submitBtn = {
      tagName: "BUTTON",
      disabled: false,
      innerHTML: "অর্ডার কনফার্ম করুন",
      textContent: "অর্ডার কনফার্ম করুন",
      style: {} as Record<string, string>,
      parentNode: {
        insertBefore() {},
      },
    };

    const formEl = {
      id: "ayat-order-form",
      parentNode: {
        replaceChild() {},
      },
      querySelector(selector: string) {
        const match = /\[name="([^"]+)"\]/.exec(selector);
        if (match && match[1]) return inputs[match[1]] ?? null;
        if (selector.includes("submit")) return submitBtn;
        return null;
      },
      appendChild() {},
      addEventListener(type: string, fn: (ev: unknown) => void) {
        formListeners[type] = formListeners[type] ?? [];
        formListeners[type].push(fn);
      },
    };

    const fakeDocument = {
      readyState: "complete",
      cookie: "_fbp=fb.1.1700000000.555",
      currentScript: {
        src: "https://app.ayathearingcare.com/ayat-connect.js",
        getAttribute(attr: string) {
          if (attr === "data-product") return "j-886";
          return null;
        },
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      getElementById(id: string) {
        if (id === "ayat-order-form") return formEl;
        return null;
      },
      createElement() {
        return {
          id: "",
          style: {} as Record<string, string>,
          innerHTML: "",
          textContent: "",
          setAttribute() {},
          scrollIntoView() {},
          querySelector() {
            return null;
          },
        };
      },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        domListeners[type] = domListeners[type] ?? [];
        domListeners[type].push(fn);
      },
    };

    const fakeWindow: Record<string, unknown> = {
      location: { href: "https://ayathearingcare.com/" },
      crypto: { randomUUID: () => "11111111-2222-3333-4444-555555555555" },
      sessionStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
      localStorage: {
        getItem: (k: string) => storage.get(`ls:${k}`) ?? null,
        setItem: (k: string, v: string) => storage.set(`ls:${k}`, v),
        removeItem: (k: string) => storage.delete(`ls:${k}`),
      },
      fbq: (...args: unknown[]) => {
        fbqCalls.push(args);
      },
    };

    const fetchStub = async (url: string) => {
      if (url.includes("/api/products/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            slug: "j-886",
            name: "J-886",
            subtitle: "sub",
            offer_price: 2490,
            regular_price: 3600,
            delivery_charge: 0,
            warranty_text: "w",
            delivery_time_text: "d",
            max_qty: 5,
          }),
        };
      }
      return {
        ok: serverResponse.status >= 200 && serverResponse.status < 300,
        status: serverResponse.status,
        text: async () => JSON.stringify(serverResponse.body),
      };
    };

    const context = vm.createContext({
      window: fakeWindow,
      document: fakeDocument,
      fetch: fetchStub,
      URL,
      Event: class {},
      setTimeout,
    });

    vm.runInContext(scriptCode, context);
    await new Promise((resolve) => setTimeout(resolve, 10));

    for (const listener of formListeners.submit ?? []) {
      listener({ preventDefault() {} });
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    return JSON.parse(JSON.stringify(fbqCalls)) as unknown[][];
  }

  // Case A: Fresh order -> fires Purchase once with server event_id & quantity
  const freshCalls = await runSubmitScenario({
    status: 201,
    body: {
      success: true,
      order_number: "AYAT-1055",
      total_amount: 4980,
      quantity: 2,
      event_id: "evt_server_555",
      currency: "BDT",
      deduplicated: false,
    },
  });
  assert.equal(freshCalls.length, 1);
  assert.deepEqual(freshCalls[0], [
    "track",
    "Purchase",
    {
      value: 4980,
      currency: "BDT",
      content_ids: ["j-886"],
      content_type: "product",
      num_items: 2,
    },
    { eventID: "evt_server_555" },
  ]);

  // Case B: Server returns deduplicated: true -> Browser Purchase must NOT fire again
  const dedupCalls = await runSubmitScenario({
    status: 200,
    body: {
      success: true,
      order_number: "AYAT-1055",
      total_amount: 4980,
      quantity: 2,
      event_id: "evt_server_555",
      currency: "BDT",
      deduplicated: true,
    },
  });
  assert.equal(dedupCalls.length, 0);

  // Case C: Duplicate 429 block -> Browser Purchase must NOT fire
  const blockedCalls = await runSubmitScenario({
    status: 429,
    body: {
      success: false,
      error: "⚠️ আপনি সম্প্রতি একটি অর্ডার করেছেন।",
    },
  });
  assert.equal(blockedCalls.length, 0);
});

function createMockOrdersStore() {
  const storedOrders: OrderRow[] = [];
  const storedOutbox: Array<{ id: number; eventId: string; capiPayloadJson: string }> = [];

  const mockProduct: ProductRow = {
    id: 1,
    slug: "j-886",
    name: "J-886 রিচার্জেবল হিয়ারিং ডিভাইস",
    subtitle: "test",
    offer_price: 2490,
    regular_price: 3600,
    delivery_charge: 0,
    warranty_text: "৩ মাস",
    delivery_time_text: "২-৪ দিন",
    max_qty: 5,
    is_active: true,
    updated_at: new Date(),
  };

  const store: OrdersStore = {
    async findByIdempotencyKey(idempotencyKey) {
      return storedOrders.find((o) => o.idempotency_key === idempotencyKey) ?? null;
    },
    async hasRecentActiveOrder(phone, clientIp, since) {
      return storedOrders.some(
        (o) =>
          o.created_at >= since &&
          o.status !== "cancelled" &&
          o.status !== "returned" &&
          (o.phone === phone || (clientIp !== null && o.client_ip === clientIp)),
      );
    },
    async findActiveProductBySlug(slug) {
      return slug === mockProduct.slug ? mockProduct : null;
    },
    async createOrderWithOutbox({
      orderValues,
      resolveEventId,
      buildCapiPayloadJson,
      enqueueOutbox,
    }) {
      const id = storedOrders.length + 1;
      const orderNumber = `AYAT-${1000 + id}`;
      const eventId = resolveEventId(id);
      const now = new Date();
      storedOrders.push({
        id,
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
        district: orderValues.district ?? "",
        upazila: orderValues.upazila ?? "",
        full_address: orderValues.full_address,
        note: orderValues.note ?? null,
        status: orderValues.status ?? "placed",
        order_source: orderValues.order_source ?? "website",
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
        created_at: now,
        updated_at: now,
      });

      let outboxId: number | null = null;
      if (enqueueOutbox) {
        outboxId = storedOutbox.length + 1;
        storedOutbox.push({
          id: outboxId,
          eventId,
          capiPayloadJson: buildCapiPayloadJson(eventId),
        });
      }
      return { orderId: id, orderNumber, eventId, outboxId };
    },
  };

  return { store, storedOrders, storedOutbox };
}

test("createCodOrder enforces idempotency deduplication, authoritative pricing, and 1-hour duplicate block", async () => {
  const { store: mockStore, storedOrders, storedOutbox } = createMockOrdersStore();

  const first = await createCodOrder(
    createOrderSchema.parse({
      product_slug: "j-886",
      customer_name: "রহিম উদ্দিন",
      phone: "01712345678",
      full_address: "ঢাকা মিরপুর ১০",
      quantity: 2,
      idempotency_key: "idem_key_001",
      event_id: "evt_order_001",
      fbp: "fb.1.1700000000.111",
    }),
    { clientIp: "103.10.20.99", userAgent: "TestAgent", referer: "https://ayathearingcare.com/" },
    mockStore,
  );

  assert.equal(first.deduplicated, false);
  assert.equal(first.orderNumber, "AYAT-1001");
  assert.equal(first.totalAmount, 4980);
  assert.equal(first.quantity, 2);
  assert.equal(first.eventId, "evt_order_001");
  assert.equal(first.outboxId, 1);
  assert.equal(storedOutbox.length, 1);

  const capiBody = JSON.parse(storedOutbox[0]!.capiPayloadJson) as {
    event_id: string;
    custom_data: { value: number; currency: string; num_items: number };
  };
  assert.equal(capiBody.event_id, first.eventId);
  assert.equal(capiBody.custom_data.value, first.totalAmount);
  assert.equal(capiBody.custom_data.currency, "BDT");
  assert.equal(capiBody.custom_data.num_items, first.quantity);

  // Same idempotency_key returns deduplicated: true without creating a second order or outbox row
  const retried = await createCodOrder(
    createOrderSchema.parse({
      product_slug: "j-886",
      customer_name: "রহিম উদ্দিন",
      phone: "01712345678",
      full_address: "ঢাকা মিরপুর ১০",
      quantity: 2,
      idempotency_key: "idem_key_001",
      event_id: "evt_order_001",
    }),
    { clientIp: "103.10.20.99", userAgent: "TestAgent", referer: null },
    mockStore,
  );
  assert.equal(retried.deduplicated, true);
  assert.equal(retried.outboxId, null);
  assert.equal(storedOrders.length, 1);
  assert.equal(storedOutbox.length, 1);

  // New idempotency_key from same phone or IP within 1 hour is rejected with 429
  await assert.rejects(
    () =>
      createCodOrder(
        createOrderSchema.parse({
          product_slug: "j-886",
          customer_name: "রহিম উদ্দিন",
          phone: "01712345678",
          full_address: "ঢাকা মিরপুর ১০",
          quantity: 1,
          idempotency_key: "idem_key_002",
          event_id: "evt_order_002",
        }),
        { clientIp: "103.10.20.99", userAgent: "TestAgent", referer: null },
        mockStore,
      ),
    (err: unknown) => err instanceof OrderServiceError && err.statusCode === 429,
  );
});

test("WhatsApp and Manual orders isolate wa_ vs web_ event_id, handle attribution, and suppress CAPI when cancelled", async () => {
  const { store, storedOrders, storedOutbox } = createMockOrdersStore();

  // 1. WhatsApp order WITH ctwa_clid -> action_source: "chat", messaging_channel: "whatsapp", wa_1_purchase
  const waAttributed = await createAdminOrder(
    createAdminOrderSchema.parse({
      product_slug: "j-886",
      customer_name: "নাসির আহমেদ",
      phone: "01812345678",
      full_address: "উত্তরা সেক্টর ৭, ঢাকা",
      quantity: 2,
      delivery_charge: 60,
      discount_amount: 100,
      order_source: "whatsapp",
      status: "confirmed",
      ctwa_clid: "ctwa_click_xyz_999",
      campaign_id: "camp_123",
    }),
    { adminId: 1 },
    store,
  );

  assert.equal(waAttributed.orderId, 1);
  assert.equal(waAttributed.eventId, "wa_1_purchase");
  assert.equal(waAttributed.totalAmount, 2490 * 2 + 60 - 100);
  assert.equal(waAttributed.outboxId, 1);
  assert.equal(hasConfirmedAttribution(storedOrders[0]!), true);

  const payload1 = JSON.parse(storedOutbox[0]!.capiPayloadJson) as {
    event_id: string;
    action_source: string;
    messaging_channel?: string;
    user_data: { ph: string[]; ctwa_clid?: string };
    custom_data: { value: number; currency: string; num_items: number };
  };
  assert.equal(payload1.event_id, "wa_1_purchase");
  assert.equal(payload1.action_source, "chat");
  assert.equal(payload1.messaging_channel, "whatsapp");
  assert.equal(payload1.user_data.ctwa_clid, "ctwa_click_xyz_999");
  assert.equal(payload1.custom_data.value, 4940);
  assert.equal(payload1.custom_data.currency, "BDT");

  // 2. Unattributed WhatsApp order (no click IDs) -> nulls preserved, action_source: "other", Unattributed
  const waUnattributed = await createAdminOrder(
    createAdminOrderSchema.parse({
      product_slug: "j-886",
      customer_name: "জামাল হোসেন",
      phone: "01912345678",
      full_address: "চকবাজার, চট্টগ্রাম",
      quantity: 1,
      order_source: "whatsapp",
      status: "placed",
      ctwa_clid: "",
      fbclid: "",
    }),
    { adminId: 1 },
    store,
  );

  assert.equal(waUnattributed.orderId, 2);
  assert.equal(waUnattributed.eventId, "wa_2_purchase");
  assert.equal(storedOrders[1]?.ctwa_clid, null);
  assert.equal(storedOrders[1]?.campaign_id, null);
  assert.equal(hasConfirmedAttribution(storedOrders[1]!), false);

  const payload2 = JSON.parse(storedOutbox[1]!.capiPayloadJson) as {
    action_source: string;
    messaging_channel?: string;
    user_data: { ctwa_clid?: string };
  };
  assert.equal(payload2.action_source, "other");
  assert.equal(payload2.messaging_channel, undefined);
  assert.equal(payload2.user_data.ctwa_clid, undefined);

  // 3. Cancelled initial status -> CAPI outbox suppressed completely
  const waCancelled = await createAdminOrder(
    createAdminOrderSchema.parse({
      product_slug: "j-886",
      customer_name: "ক্যান্সেল টেস্ট",
      phone: "01612345678",
      full_address: "রাজশাহী সদর",
      quantity: 1,
      order_source: "manual",
      status: "cancelled",
    }),
    { adminId: 1 },
    store,
  );

  assert.equal(waCancelled.orderId, 3);
  assert.equal(waCancelled.eventId, "wa_3_purchase");
  assert.equal(waCancelled.outboxId, null);
  assert.equal(storedOutbox.length, 2);

  // 4. Website order without client event_id uses web_<id>_purchase (strictly isolated from wa_)
  const webOrder = await createCodOrder(
    createOrderSchema.parse({
      product_slug: "j-886",
      customer_name: "ওয়েব কাস্টমার",
      phone: "01512345678",
      full_address: "সিলেট সদর",
    }),
    { clientIp: "103.10.20.77", userAgent: "Mozilla/5.0", referer: "https://ayathearingcare.com/" },
    store,
  );
  assert.equal(webOrder.orderId, 4);
  assert.equal(webOrder.eventId, "web_4_purchase");
  assert.notEqual(webOrder.eventId, waAttributed.eventId);

  // 5. Outbox idempotency: dispatching wa_1_purchase twice sends to Meta only once
  const { repo: outboxRepo } = createInMemoryOutboxRepo([
    {
      id: 1,
      event_id: storedOutbox[0]!.eventId,
      payload_json: storedOutbox[0]!.capiPayloadJson,
      status: "pending",
      attempts: 0,
      last_error: null,
    },
  ]);

  let metaSendCount = 0;
  const mockMetaFetch: typeof fetch = async () => {
    metaSendCount += 1;
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
  };
  const capiDeps = {
    repo: outboxRepo,
    fetchFn: mockMetaFetch,
    metaConfig: () => ({
      pixelId: "995821043491615",
      accessToken: "token",
      testEventCode: "",
    }),
  };

  assert.equal(await dispatchMetaOutboxById(1, { deps: capiDeps }), true);
  assert.equal(await dispatchMetaOutboxById(1, { deps: capiDeps }), true);
  assert.equal(metaSendCount, 1);
});

test("META_TEST_EVENT_CODE is omitted when empty and access_token stays out of Graph URL", async () => {
  const payload = buildMetaPurchasePayload({
    eventId: "evt_test_code_check",
    eventTimeUnix: 1733800000,
    phone: "01712345678",
    value: 2490,
    productSlug: "j-886",
    quantity: 1,
  });

  const capturedRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const captureFetch: typeof fetch = async (url, init) => {
    capturedRequests.push({
      url: String(url),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
  };

  // Empty META_TEST_EVENT_CODE -> omitted from body
  const repoA = createInMemoryOutboxRepo([
    {
      id: 301,
      event_id: "evt_test_code_check",
      payload_json: JSON.stringify(payload),
      status: "pending",
      attempts: 0,
      last_error: null,
    },
  ]);

  await dispatchMetaOutboxById(301, {
    deps: {
      repo: repoA.repo,
      fetchFn: captureFetch,
      metaConfig: () => ({
        pixelId: "995821043491615",
        accessToken: "secret-capi-token",
        testEventCode: "",
      }),
    },
  });

  assert.equal(capturedRequests.length, 1);
  assert.equal(capturedRequests[0]?.url.includes("secret-capi-token"), false);
  assert.equal("test_event_code" in (capturedRequests[0]?.body ?? {}), false);

  // Non-empty META_TEST_EVENT_CODE -> included in body
  const repoB = createInMemoryOutboxRepo([
    {
      id: 302,
      event_id: "evt_test_code_check",
      payload_json: JSON.stringify(payload),
      status: "pending",
      attempts: 0,
      last_error: null,
    },
  ]);

  await dispatchMetaOutboxById(302, {
    deps: {
      repo: repoB.repo,
      fetchFn: captureFetch,
      metaConfig: () => ({
        pixelId: "995821043491615",
        accessToken: "secret-capi-token",
        testEventCode: "TEST999",
      }),
    },
  });

  assert.equal(capturedRequests.length, 2);
  assert.equal(capturedRequests[1]?.body.test_event_code, "TEST999");
});

test("/api/cron/retry-meta rejects missing or invalid CRON_SECRET bearer token with 401", async () => {
  const prevCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "expected_cron_secret_123";

  try {
    const resNoAuthGet = await getCronRetry(
      new NextRequest("https://app.ayathearingcare.com/api/cron/retry-meta"),
    );
    assert.equal(resNoAuthGet.status, 401);

    const resWrongAuthPost = await postCronRetry(
      new NextRequest("https://app.ayathearingcare.com/api/cron/retry-meta", {
        method: "POST",
        headers: { authorization: "Bearer wrong_secret" },
      }),
    );
    assert.equal(resWrongAuthPost.status, 401);
  } finally {
    if (prevCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = prevCronSecret;
    }
  }
});
