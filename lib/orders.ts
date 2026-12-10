import crypto from "node:crypto";
import { and, eq, gte, notInArray, or } from "drizzle-orm";
import { db } from "@/db";
import {
  metaEventOutbox,
  orders,
  orderStatusHistory,
  products,
  type OrderRow,
} from "@/db/schema";
import { buildMetaPurchasePayload } from "@/lib/meta/capi";
import { toBanglaDigits } from "@/lib/format";
import { type CreateOrderInput, normalizeBdPhone } from "@/lib/validation";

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
  orderNumber: string;
  totalAmount: number;
  eventId: string;
  currency: "BDT";
  deduplicated: boolean;
  outboxId: number | null;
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
    orderValues: Omit<typeof orders.$inferInsert, "order_number">;
    capiPayloadJson: string;
    eventId: string;
  }): Promise<{ orderId: number; orderNumber: string; outboxId: number }>;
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

  async createOrderWithOutbox({ orderValues, capiPayloadJson, eventId }) {
    return db.transaction(async (tx) => {
      const tempOrderNumber = `TMP-${crypto.randomUUID().slice(0, 20)}`;

      const [insertRes] = await tx.insert(orders).values({
        ...orderValues,
        order_number: tempOrderNumber,
      });

      const orderId = Number(insertRes.insertId);
      const orderNumber = `AYAT-${1000 + orderId}`;

      await tx
        .update(orders)
        .set({ order_number: orderNumber })
        .where(eq(orders.id, orderId));

      await tx.insert(orderStatusHistory).values({
        order_id: orderId,
        old_status: "new",
        new_status: "placed",
        changed_by_admin_id: null,
        note: "Customer placed COD order",
      });

      const [outboxRes] = await tx.insert(metaEventOutbox).values({
        order_id: orderId,
        event_name: "Purchase",
        event_id: eventId,
        payload_json: capiPayloadJson,
        status: "pending",
        attempts: 0,
      });

      return {
        orderId,
        orderNumber,
        outboxId: Number(outboxRes.insertId),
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
      orderNumber: existingOrder.order_number,
      totalAmount: existingOrder.total_amount,
      eventId: existingOrder.event_id,
      currency: "BDT",
      deduplicated: true,
      outboxId: null,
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
  const eventId = input.event_id?.trim() || `evt_${crypto.randomUUID()}`;
  const eventSourceUrl = input.event_source_url?.trim() || meta.referer || null;

  const capiPayload = buildMetaPurchasePayload({
    eventId,
    eventTimeUnix: Math.floor(Date.now() / 1000),
    eventSourceUrl,
    phone: normalizedPhone,
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
    fbp: input.fbp,
    fbc: input.fbc,
    value: totalAmount,
    productSlug: product.slug,
    quantity: input.quantity,
  });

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
      district: input.district.trim(),
      upazila: input.upazila.trim(),
      full_address: input.full_address.trim(),
      note: input.note?.trim() ? input.note.trim() : null,
      status: "placed",
      idempotency_key: idempotencyKey,
      event_id: eventId,
      fbp: input.fbp?.trim() || null,
      fbc: input.fbc?.trim() || null,
      client_ip: meta.clientIp,
      user_agent: meta.userAgent,
    },
    capiPayloadJson: JSON.stringify(capiPayload),
    eventId,
  });

  return {
    orderNumber: created.orderNumber,
    totalAmount,
    eventId,
    currency: "BDT",
    deduplicated: false,
    outboxId: created.outboxId,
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
