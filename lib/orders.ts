import crypto from "node:crypto";
import { and, eq, gte, notInArray, or } from "drizzle-orm";
import { db } from "@/db";
import {
  metaEventOutbox,
  orders,
  orderStatusHistory,
  products,
  type OrderRow,
  type OrderSource,
} from "@/db/schema";
import { lookupVisitorAttribution } from "@/lib/meta/attribution";
import { buildMetaPurchasePayload } from "@/lib/meta/capi";
import { toBanglaDigits } from "@/lib/format";
import {
  type CreateAdminOrderInput,
  type CreateOrderInput,
  normalizeBdPhone,
} from "@/lib/validation";

export class OrderServiceError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = "OrderServiceError";
    this.statusCode = statusCode;
  }
}

export interface CreateOrderMeta {
  clientIp: string | null;
  userAgent: string | null;
  referer: string | null;
}

export interface CreateOrderResult {
  orderId: number;
  orderNumber: string;
  totalAmount: number;
  eventId: string;
  currency: "BDT";
  deduplicated: boolean;
  outboxId: number | null;
  orderSource: OrderSource;
  productName: string;
  quantity: number;
  customerName: string;
  phone: string;
  fullAddress: string;
}

export interface OrdersStore {
  findByIdempotencyKey(idempotencyKey: string): Promise<OrderRow | null>;
  hasRecentActiveOrder(phone: string, clientIp: string | null, since: Date): Promise<boolean>;
  findActiveProductBySlug(slug: string): Promise<typeof products.$inferSelect | null>;
  createOrderWithOutbox(params: {
    orderValues: Omit<typeof orders.$inferInsert, "order_number" | "event_id">;
    resolveEventId: (orderId: number) => string;
    buildCapiPayloadJson: (eventId: string) => string;
    enqueueOutbox: boolean;
    historyNote: string;
    changedByAdminId: number | null;
  }): Promise<{
    orderId: number;
    orderNumber: string;
    eventId: string;
    outboxId: number | null;
  }>;
}

const drizzleOrdersStore: OrdersStore = {
  async findByIdempotencyKey(idempotencyKey) {
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.idempotency_key, idempotencyKey))
      .limit(1);
    return rows[0] ?? null;
  },

  async hasRecentActiveOrder(phone, clientIp, since) {
    const duplicateIdentityCond = clientIp
      ? or(eq(orders.phone, phone), eq(orders.client_ip, clientIp))
      : eq(orders.phone, phone);

    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          gte(orders.created_at, since),
          notInArray(orders.status, ["cancelled", "returned"]),
          duplicateIdentityCond,
        ),
      )
      .limit(1);

    return rows.length > 0;
  },

  async findActiveProductBySlug(slug) {
    const rows = await db
      .select()
      .from(products)
      .where(and(eq(products.slug, slug), eq(products.is_active, true)))
      .limit(1);
    return rows[0] ?? null;
  },

  async createOrderWithOutbox({
    orderValues,
    resolveEventId,
    buildCapiPayloadJson,
    enqueueOutbox,
    historyNote,
    changedByAdminId,
  }) {
    return db.transaction(async (tx) => {
      const tempOrderNumber = `TMP-${crypto.randomUUID().slice(0, 20)}`;
      const tempEventId = `tmp_evt_${crypto.randomUUID()}`;

      const [insertRes] = await tx.insert(orders).values({
        ...orderValues,
        order_number: tempOrderNumber,
        event_id: tempEventId,
      });

      const orderId = Number(insertRes.insertId);
      const orderNumber = `AYAT-${1000 + orderId}`;
      const finalEventId = resolveEventId(orderId);

      await tx
        .update(orders)
        .set({
          order_number: orderNumber,
          event_id: finalEventId,
        })
        .where(eq(orders.id, orderId));

      await tx.insert(orderStatusHistory).values({
        order_id: orderId,
        old_status: "new",
        new_status: orderValues.status ?? "placed",
        changed_by_admin_id: changedByAdminId,
        note: historyNote,
      });

      let outboxId: number | null = null;
      if (enqueueOutbox) {
        const [outboxRes] = await tx.insert(metaEventOutbox).values({
          order_id: orderId,
          event_name: "Purchase",
          event_id: finalEventId,
          payload_json: buildCapiPayloadJson(finalEventId),
          status: "pending",
          attempts: 0,
        });
        outboxId = Number(outboxRes.insertId);
      }

      return {
        orderId,
        orderNumber,
        eventId: finalEventId,
        outboxId,
      };
    });
  },
};

export async function createCodOrder(
  input: CreateOrderInput,
  meta: CreateOrderMeta,
  store: OrdersStore = drizzleOrdersStore,
): Promise<CreateOrderResult> {
  if (input.honeypot && input.honeypot.trim().length > 0) {
    throw new OrderServiceError("Invalid order submission.", 400);
  }

  const normalizedPhone = normalizeBdPhone(input.phone);
  if (!normalizedPhone) {
    throw new OrderServiceError(
      "সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।",
      400,
    );
  }

  const idempotencyKey =
    input.idempotency_key?.trim() || `idem_${crypto.randomUUID()}`;

  const existingOrder = await store.findByIdempotencyKey(idempotencyKey);
  if (existingOrder) {
    return {
      orderId: existingOrder.id,
      orderNumber: existingOrder.order_number,
      totalAmount: existingOrder.total_amount,
      eventId: existingOrder.event_id,
      currency: "BDT",
      deduplicated: true,
      outboxId: null,
      orderSource: existingOrder.order_source,
      productName: existingOrder.product_name,
      quantity: existingOrder.quantity,
      customerName: existingOrder.customer_name,
      phone: existingOrder.phone,
      fullAddress: existingOrder.full_address,
    };
  }

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const hasRecentDuplicate = await store.hasRecentActiveOrder(
    normalizedPhone,
    meta.clientIp,
    oneHourAgo,
  );

  if (hasRecentDuplicate) {
    throw new OrderServiceError(
      "⚠️ আপনি সম্প্রতি একটি অর্ডার করেছেন। অনুগ্রহ করে ১ ঘণ্টা পরে আবার চেষ্টা করুন।",
      429,
    );
  }

  const product = await store.findActiveProductBySlug(input.product_slug);
  if (!product) {
    throw new OrderServiceError(
      "দুঃখিত, এই পণ্যটি বর্তমানে অর্ডারের জন্য উপলব্ধ নয়।",
      404,
    );
  }

  if (input.quantity < 1 || input.quantity > product.max_qty) {
    throw new OrderServiceError(
      `একবারে সর্বোচ্চ ${toBanglaDigits(product.max_qty)}টি অর্ডার করা যাবে।`,
      400,
    );
  }

  const unitPrice = product.offer_price;
  const deliveryCharge = product.delivery_charge;
  const totalAmount = unitPrice * input.quantity + deliveryCharge;
  const providedEventId = input.event_id?.trim() || null;
  const eventSourceUrl = input.event_source_url?.trim() || meta.referer || null;

  const isCustomStore = store !== drizzleOrdersStore;
  const storedAttr = await lookupVisitorAttribution({
    phone: normalizedPhone,
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
    queryDb: !isCustomStore,
  });

  const resolvedFbp = input.fbp?.trim() || storedAttr?.fbp || null;
  const resolvedFbc = input.fbc?.trim() || storedAttr?.fbc || null;
  const resolvedFbclid = input.fbclid?.trim() || storedAttr?.fbclid || null;
  const resolvedIp = meta.clientIp || storedAttr?.clientIp || null;
  const resolvedUa = meta.userAgent || storedAttr?.userAgent || null;
  const resolvedDistrict = input.district.trim() || storedAttr?.city || "";

  const created = await store.createOrderWithOutbox({
    orderValues: {
      product_id: product.id,
      product_slug: product.slug,
      product_name: product.name,
      unit_price: unitPrice,
      quantity: input.quantity,
      delivery_charge: deliveryCharge,
      total_amount: totalAmount,
      customer_name: input.customer_name.trim(),
      phone: normalizedPhone,
      district: resolvedDistrict,
      upazila: input.upazila.trim(),
      full_address: input.full_address.trim(),
      note: input.note?.trim() ? input.note.trim() : null,
      status: "placed",
      order_source: "website",
      ctwa_clid: null,
      fbclid: resolvedFbclid,
      idempotency_key: idempotencyKey,
      fbp: resolvedFbp,
      fbc: resolvedFbc,
      campaign_id: input.campaign_id ?? null,
      adset_id: input.adset_id ?? null,
      ad_id: input.ad_id ?? null,
      utm_source: input.utm_source ?? null,
      utm_medium: input.utm_medium ?? null,
      client_ip: resolvedIp,
      user_agent: resolvedUa,
    },
    resolveEventId: (orderId) => providedEventId || `web_${orderId}_purchase`,
    buildCapiPayloadJson: (eventId) =>
      JSON.stringify(
        buildMetaPurchasePayload({
          eventId,
          eventTimeUnix: Math.floor(Date.now() / 1000),
          actionSource: "website",
          eventSourceUrl,
          phone: normalizedPhone,
          customerName: input.customer_name.trim(),
          district: resolvedDistrict,
          fullAddress: input.full_address.trim(),
          externalId: normalizedPhone,
          clientIp: resolvedIp,
          userAgent: resolvedUa,
          fbp: resolvedFbp,
          fbc: resolvedFbc,
          value: totalAmount,
          productSlug: product.slug,
          quantity: input.quantity,
        }),
      ),
    enqueueOutbox: true,
    historyNote: "Customer placed COD order via website",
    changedByAdminId: null,
  });

  return {
    orderId: created.orderId,
    orderNumber: created.orderNumber,
    totalAmount,
    eventId: created.eventId,
    currency: "BDT",
    deduplicated: false,
    outboxId: created.outboxId,
    orderSource: "website",
    productName: product.name,
    quantity: input.quantity,
    customerName: input.customer_name.trim(),
    phone: normalizedPhone,
    fullAddress: input.full_address.trim(),
  };
}

export async function createAdminOrder(
  input: CreateAdminOrderInput,
  meta: {
    adminId: number | null;
    idempotencyKey?: string;
    historyNote?: string;
  },
  store: OrdersStore = drizzleOrdersStore,
): Promise<CreateOrderResult> {
  const normalizedPhone = normalizeBdPhone(input.phone);
  if (!normalizedPhone) {
    throw new OrderServiceError(
      "Enter a valid 11-digit Bangladeshi mobile number (013–019).",
      400,
    );
  }

  const idempotencyKey =
    meta.idempotencyKey?.trim() || `adm_${crypto.randomUUID()}`;

  if (meta.idempotencyKey) {
    const existingOrder = await store.findByIdempotencyKey(idempotencyKey);
    if (existingOrder) {
      return {
        orderId: existingOrder.id,
        orderNumber: existingOrder.order_number,
        totalAmount: existingOrder.total_amount,
        eventId: existingOrder.event_id,
        currency: "BDT",
        deduplicated: true,
        outboxId: null,
        orderSource: existingOrder.order_source,
        productName: existingOrder.product_name,
        quantity: existingOrder.quantity,
        customerName: existingOrder.customer_name,
        phone: existingOrder.phone,
        fullAddress: existingOrder.full_address,
      };
    }
  }

  const product = await store.findActiveProductBySlug(input.product_slug);
  if (!product) {
    throw new OrderServiceError("Selected product was not found or is inactive.", 404);
  }

  const unitPrice = product.offer_price;
  const deliveryCharge = input.delivery_charge ?? product.delivery_charge;
  const discountAmount = input.discount_amount ?? 0;
  const totalAmount = Math.max(
    0,
    unitPrice * input.quantity + deliveryCharge - discountAmount,
  );
  const isCancelled = input.status === "cancelled";
  const hasCtwaClid = Boolean(input.ctwa_clid && input.ctwa_clid.trim().length > 0);

  const historyParts = [
    meta.historyNote ??
      (meta.adminId !== null
        ? `Admin created ${input.order_source} order`
        : `Auto-created ${input.order_source} order`),
    discountAmount > 0 ? `Discount: ৳${discountAmount}` : null,
    input.note ? `Note: ${input.note}` : null,
  ].filter(Boolean);

  const isCustomStore = store !== drizzleOrdersStore;
  const storedAttr = await lookupVisitorAttribution({
    phone: normalizedPhone,
    queryDb: !isCustomStore,
  });
  const resolvedFbp = input.fbp?.trim() || storedAttr?.fbp || null;
  const resolvedFbc = input.fbc?.trim() || storedAttr?.fbc || null;
  const resolvedFbclid = input.fbclid?.trim() || storedAttr?.fbclid || null;
  const resolvedDistrict = input.district.trim() || storedAttr?.city || "";

  const created = await store.createOrderWithOutbox({
    orderValues: {
      product_id: product.id,
      product_slug: product.slug,
      product_name: product.name,
      unit_price: unitPrice,
      quantity: input.quantity,
      delivery_charge: deliveryCharge,
      total_amount: totalAmount,
      customer_name: input.customer_name.trim(),
      phone: normalizedPhone,
      district: resolvedDistrict,
      upazila: input.upazila.trim(),
      full_address: input.full_address.trim(),
      note: input.note ?? null,
      status: input.status,
      order_source: input.order_source,
      ctwa_clid: input.ctwa_clid ?? null,
      fbclid: resolvedFbclid,
      idempotency_key: idempotencyKey,
      fbp: resolvedFbp,
      fbc: resolvedFbc,
      campaign_id: input.campaign_id ?? null,
      adset_id: input.adset_id ?? null,
      ad_id: input.ad_id ?? null,
      utm_source: input.utm_source ?? null,
      utm_medium: input.utm_medium ?? null,
      client_ip: storedAttr?.clientIp ?? null,
      user_agent: storedAttr?.userAgent ?? null,
    },
    resolveEventId: (orderId) => `wa_${orderId}_purchase`,
    buildCapiPayloadJson: (eventId) =>
      JSON.stringify(
        buildMetaPurchasePayload({
          eventId,
          eventTimeUnix: Math.floor(Date.now() / 1000),
          actionSource: hasCtwaClid ? "business_messaging" : "other",
          messagingChannel: hasCtwaClid ? "whatsapp" : undefined,
          phone: normalizedPhone,
          customerName: input.customer_name.trim(),
          district: resolvedDistrict,
          fullAddress: input.full_address.trim(),
          externalId: normalizedPhone,
          clientIp: storedAttr?.clientIp ?? null,
          userAgent: storedAttr?.userAgent ?? null,
          fbp: resolvedFbp,
          fbc: resolvedFbc,
          ctwaClid: input.ctwa_clid,
          value: totalAmount,
          productSlug: product.slug,
          quantity: input.quantity,
        }),
      ),
    enqueueOutbox: !isCancelled,
    historyNote: historyParts.join(" · ").slice(0, 500),
    changedByAdminId: meta.adminId,
  });

  return {
    orderId: created.orderId,
    orderNumber: created.orderNumber,
    totalAmount,
    eventId: created.eventId,
    currency: "BDT",
    deduplicated: false,
    outboxId: created.outboxId,
    orderSource: input.order_source,
    productName: product.name,
    quantity: input.quantity,
    customerName: input.customer_name.trim(),
    phone: normalizedPhone,
    fullAddress: input.full_address.trim(),
  };
}

export type OrderWithMeta = OrderRow & {
  meta_status: string | null;
};
