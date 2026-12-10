import { NextRequest, NextResponse } from "next/server";
import { queryAdminOrders } from "@/lib/admin-orders";
import { getAdminSession } from "@/lib/auth";
import { applyCorsHeaders, handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { buildCourierCsv } from "@/lib/csv";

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
      limit: 1000,
    });

    const csv = buildCourierCsv(data.orders);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const headers = new Headers({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ayat-courier-orders-${dateStamp}.csv"`,
      "Cache-Control": "no-store",
    });
    applyCorsHeaders(headers, request);

    return new NextResponse(csv, {
      status: 200,
      headers,
    });
  } catch (error) {
    console.error("[GET /api/admin/orders/export] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to export courier CSV." },
      { status: 500 },
    );
  }
}
