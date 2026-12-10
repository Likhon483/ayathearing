import { NextRequest } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { getWhatsAppConfig } from "@/lib/env";
import { sendWhatsAppMediaMessage } from "@/lib/whatsapp/client";
import {
  buildMediaOutboundMessageBody,
  getWhatsAppMediaById,
  sanitizeMediaCaption,
} from "@/lib/whatsapp/media";
import {
  getInboxConversationDetail,
  recordOutboundWhatsAppMessage,
} from "@/lib/whatsapp/service";

export const dynamic = "force-dynamic";

const sendMediaSchema = z.object({
  conversationId: z.coerce.number().int().positive(),
  mediaId: z.coerce.number().int().positive(),
});

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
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

  const parsed = sendMediaSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: "conversationId and mediaId are required." },
      { status: 400 },
    );
  }

  try {
    const [detail, media] = await Promise.all([
      getInboxConversationDetail(parsed.data.conversationId),
      getWhatsAppMediaById(parsed.data.mediaId),
    ]);

    if (!detail) {
      return jsonWithCors(
        request,
        { error: "Conversation not found." },
        { status: 404 },
      );
    }

    if (!media) {
      return jsonWithCors(
        request,
        { error: "Media item not found." },
        { status: 404 },
      );
    }

    const cleanCaption = sanitizeMediaCaption(media.caption);
    const { phoneNumberId, accessToken } = getWhatsAppConfig();

    const sendRes = await sendWhatsAppMediaMessage({
      to: detail.conversation.wa_phone,
      mediaType: media.media_type,
      metaMediaId: media.meta_media_id,
      sourceUrl: media.source_url,
      caption: cleanCaption,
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

    const outboundBody = buildMediaOutboundMessageBody(
      media.media_type,
      media.title,
      cleanCaption,
    );

    const message = await recordOutboundWhatsAppMessage({
      conversationId: detail.conversation.id,
      waMessageId: sendRes.waMessageId,
      body: outboundBody,
      senderType: "human",
    });

    return jsonWithCors(request, { ok: true, message }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/admin/whatsapp/send-media] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to send WhatsApp media." },
      { status: 500 },
    );
  }
}
