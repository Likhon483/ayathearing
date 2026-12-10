import { after, NextRequest } from "next/server";
import { queryAdminOrders } from "@/lib/admin-orders";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { dispatchMetaOutboxById } from "@/lib/meta/capi";
import { createAdminOrder, OrderServiceError } from "@/lib/orders";
import { createAdminOrderSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  try {
    const sp = request.nextUrl.searchParams;
    const data = await queryAdminOrders({
      q: sp.get("q") ?? undefined,
      status: sp.get("status") ?? undefined,
      source: sp.get("source") ?? undefined,
      range: sp.get("range") ?? undefined,
      limit: sp.get("limit") ? Number(sp.get("limit")) : 200,
    });

    return jsonWithCors(request, data, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/orders] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load orders." },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createAdminOrderSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return jsonWithCors(
      request,
      {
        error: firstIssue?.message ?? "Please check the order form fields.",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 },
    );
  }

  try {
    const result = await createAdminOrder(parsed.data, { adminId: admin.id });

    if (result.outboxId !== null) {
      const outboxId = result.outboxId;
      after(async () => {
        try {
          await dispatchMetaOutboxById(outboxId);
        } catch (error) {
          console.error("[POST /api/admin/orders] Post-response CAPI error:", error);
        }
      });
    }

    return jsonWithCors(
      request,
      {
        ok: true,
        order_id: result.orderId,
        order_number: result.orderNumber,
        order_source: result.orderSource,
        event_id: result.eventId,
        total_amount: result.totalAmount,
        quantity: result.quantity,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return jsonWithCors(
        request,
        { error: error.message },
        { status: error.statusCode },
      );
    }

    console.error("[POST /api/admin/orders] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to create admin order." },
      { status: 500 },
    );
  }
}
