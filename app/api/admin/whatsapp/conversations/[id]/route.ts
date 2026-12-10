import { NextRequest } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { whatsappConversationPatchSchema } from "@/lib/validation";
import {
  getInboxConversationDetail,
  updateWhatsAppConversation,
} from "@/lib/whatsapp/service";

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
  const conversationId = Number(id);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return jsonWithCors(
      request,
      { error: "Invalid conversation ID." },
      { status: 400 },
    );
  }

  try {
    const detail = await getInboxConversationDetail(conversationId);
    if (!detail) {
      return jsonWithCors(
        request,
        { error: "Conversation not found." },
        { status: 404 },
      );
    }

    return jsonWithCors(request, detail, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/whatsapp/conversations/[id]] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load conversation messages." },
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
  const conversationId = Number(id);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return jsonWithCors(
      request,
      { error: "Invalid conversation ID." },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = whatsappConversationPatchSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return jsonWithCors(
      request,
      { error: firstIssue?.message ?? "Invalid update payload." },
      { status: 400 },
    );
  }

  try {
    const updated = await updateWhatsAppConversation(conversationId, parsed.data);
    if (!updated) {
      return jsonWithCors(
        request,
        { error: "Conversation not found." },
        { status: 404 },
      );
    }

    const detail = await getInboxConversationDetail(conversationId);
    return jsonWithCors(
      request,
      { ok: true, conversation: detail?.conversation ?? null },
      { status: 200 },
    );
  } catch (error) {
    console.error("[PATCH /api/admin/whatsapp/conversations/[id]] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to update conversation." },
      { status: 500 },
    );
  }
}
