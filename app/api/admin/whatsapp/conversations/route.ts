import { NextRequest } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { listInboxConversations } from "@/lib/whatsapp/service";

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
    const conversations = await listInboxConversations({
      status: sp.get("status") ?? undefined,
      channel: sp.get("channel") ?? undefined,
      q: sp.get("q") ?? undefined,
      limit: sp.get("limit") ? Number(sp.get("limit")) : 100,
    });

    return jsonWithCors(request, { conversations }, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/whatsapp/conversations] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load WhatsApp conversations." },
      { status: 500 },
    );
  }
}
