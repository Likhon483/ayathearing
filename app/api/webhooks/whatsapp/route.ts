import { after, NextRequest, NextResponse } from "next/server";
import { getWhatsAppConfig } from "@/lib/env";
import { processWhatsAppWebhookPost } from "@/lib/whatsapp/service";
import { verifyMetaWebhookSignature } from "@/lib/whatsapp/webhook";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const mode = sp.get("hub.mode");
  const token = sp.get("hub.verify_token");
  const challenge = sp.get("hub.challenge");
  const { verifyToken } = getWhatsAppConfig();

  if (
    mode === "subscribe" &&
    verifyToken.length > 0 &&
    token === verifyToken &&
    challenge !== null
  ) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return NextResponse.json(
    { error: "Webhook verification failed." },
    { status: 403 },
  );
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const { metaAppSecret } = getWhatsAppConfig();

  if (metaAppSecret) {
    const signature = request.headers.get("x-hub-signature-256");
    if (!verifyMetaWebhookSignature(rawBody, signature, metaAppSecret)) {
      return NextResponse.json(
        { error: "Invalid webhook signature." },
        { status: 401 },
      );
    }
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    // Strictly await Gemini reply & WhatsApp Graph API outbound dispatch before returning HTTP 200.
    const result = await processWhatsAppWebhookPost(payload, {
      deferBackground: (task) => {
        try {
          after(task);
        } catch {
          void task();
        }
      },
    });

    return NextResponse.json(
      {
        status: "ok",
        received: true,
        eventsProcessed: result.eventsProcessed,
        messagesInserted: result.messagesInserted,
        duplicatesSkipped: result.duplicatesSkipped,
        autoOrdersCreated: result.autoOrdersCreated.map((o) => o.orderNumber),
        aiRepliesSent: result.aiRepliesSent.length,
        aiDiagnostic: result.aiDiagnostic,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[POST /api/webhooks/whatsapp] Processing error:", error);
    return NextResponse.json(
      { error: "Failed to process WhatsApp webhook." },
      { status: 500 },
    );
  }
}
