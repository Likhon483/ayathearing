import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { metaEventOutbox } from "@/db/schema";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { dispatchMetaOutboxById, sanitizeOutboxErrorForUi } from "@/lib/meta/capi";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function POST(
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
    const rows = await db
      .select()
      .from(metaEventOutbox)
      .where(eq(metaEventOutbox.order_id, orderId))
      .limit(1);

    const outbox = rows[0];
    if (!outbox) {
      return jsonWithCors(
        request,
        { error: "Meta outbox record not found for this order." },
        { status: 404 },
      );
    }

    const sent = await dispatchMetaOutboxById(outbox.id);

    const updatedRows = await db
      .select()
      .from(metaEventOutbox)
      .where(eq(metaEventOutbox.id, outbox.id))
      .limit(1);

    const updated = updatedRows[0];

    return jsonWithCors(
      request,
      {
        ok: sent,
        status: updated?.status ?? "failed",
        attempts: updated?.attempts ?? outbox.attempts + 1,
        last_error: sanitizeOutboxErrorForUi(updated?.last_error),
        sent_at: updated?.sent_at ? updated.sent_at.toISOString() : null,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[POST /api/admin/orders/[id]/retry-meta] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to retry Meta CAPI event." },
      { status: 500 },
    );
  }
}
