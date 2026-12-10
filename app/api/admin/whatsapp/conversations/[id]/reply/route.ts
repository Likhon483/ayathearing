import { NextRequest } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { getWhatsAppConfig } from "@/lib/env";
import { whatsappReplySchema } from "@/lib/validation";
import { sendWhatsAppTextMessage } from "@/lib/whatsapp/client";
import {
  getInboxConversationDetail,
  recordOutboundWhatsAppMessage,
} from "@/lib/whatsapp/service";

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

  const parsed = whatsappReplySchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Message body is required." },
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

    const { phoneNumberId, accessToken } = getWhatsAppConfig();
    const sendRes = await sendWhatsAppTextMessage({
      to: detail.conversation.wa_phone,
      body: parsed.data.body,
      phoneNumberId,
      accessToken,
    });

    if (!sendRes.ok) {
      return jsonWithCors(
        request,
        { error: sendRes.error },
        { status: sendRes.statusCode },
      );
    }

    const message = await recordOutboundWhatsAppMessage({
      conversationId,
      waMessageId: sendRes.waMessageId,
      body: parsed.data.body,
    });

    return jsonWithCors(request, { ok: true, message }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/admin/whatsapp/conversations/[id]/reply] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to send WhatsApp reply." },
      { status: 500 },
    );
  }
}
