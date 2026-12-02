import { NextRequest } from "next/server";
import { queryAdminOrders } from "@/lib/admin-orders";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";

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
