import { NextRequest } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  adminUsers,
  metaEventOutbox,
  orders,
  orderStatusHistory,
} from "@/db/schema";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { sanitizeOutboxErrorForUi } from "@/lib/meta/capi";
import { updateOrderStatusSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return jsonWithCors(request, { error: "Invalid order id." }, { status: 400 });
  }

  try {
    const orderRows = await db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    const order = orderRows[0];
    if (!order) {
      return jsonWithCors(request, { error: "Order not found." }, { status: 404 });
    }

    const [historyRows, outboxRows, phoneCountRows] = await Promise.all([
      db
        .select({
          id: orderStatusHistory.id,
          old_status: orderStatusHistory.old_status,
          new_status: orderStatusHistory.new_status,
          changed_by_admin_id: orderStatusHistory.changed_by_admin_id,
          changed_by_name: adminUsers.name,
          note: orderStatusHistory.note,
          created_at: orderStatusHistory.created_at,
        })
        .from(orderStatusHistory)
        .leftJoin(
          adminUsers,
          eq(adminUsers.id, orderStatusHistory.changed_by_admin_id),
        )
        .where(eq(orderStatusHistory.order_id, orderId))
        .orderBy(desc(orderStatusHistory.created_at), desc(orderStatusHistory.id)),
      db
        .select()
        .from(metaEventOutbox)
        .where(eq(metaEventOutbox.order_id, orderId))
        .limit(1),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(orders)
        .where(eq(orders.phone, order.phone)),
    ]);

    const outbox = outboxRows[0] ?? null;

    return jsonWithCors(
      request,
      {
        order: {
          ...order,
          created_at: order.created_at.toISOString(),
          updated_at: order.updated_at.toISOString(),
          phone_order_count: Number(phoneCountRows[0]?.count ?? 1),
        },
        history: historyRows.map((h) => ({
          ...h,
          created_at: h.created_at.toISOString(),
        })),
        metaOutbox: outbox
          ? {
              id: outbox.id,
              event_name: outbox.event_name,
              event_id: outbox.event_id,
              status: outbox.status,
              attempts: outbox.attempts,
              last_error: sanitizeOutboxErrorForUi(outbox.last_error),
              created_at: outbox.created_at.toISOString(),
              sent_at: outbox.sent_at ? outbox.sent_at.toISOString() : null,
            }
          : null,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET /api/admin/orders/[id]] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load order details." },
      { status: 500 },
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return jsonWithCors(request, { error: "Invalid order id." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateOrderStatusSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid status payload." },
      { status: 400 },
    );
  }

  try {
    const existingRows = await db
      .select({ id: orders.id, status: orders.status })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      return jsonWithCors(request, { error: "Order not found." }, { status: 404 });
    }

    const oldStatus = existing.status;
    const newStatus = parsed.data.status;

    if (oldStatus === newStatus && !parsed.data.note?.trim()) {
      return jsonWithCors(
        request,
        { ok: true, status: newStatus, unchanged: true },
        { status: 200 },
      );
    }

    await db.transaction(async (tx) => {
      await tx
        .update(orders)
        .set({ status: newStatus })
        .where(eq(orders.id, orderId));

      await tx.insert(orderStatusHistory).values({
        order_id: orderId,
        old_status: oldStatus,
        new_status: newStatus,
        changed_by_admin_id: admin.id,
        note: parsed.data.note?.trim() || null,
      });
    });

    return jsonWithCors(
      request,
      { ok: true, old_status: oldStatus, status: newStatus },
      { status: 200 },
    );
  } catch (error) {
    console.error("[PATCH /api/admin/orders/[id]] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to update order status." },
      { status: 500 },
    );
  }
}
