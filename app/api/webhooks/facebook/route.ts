import { NextRequest, NextResponse } from "next/server";
import { getWhatsAppConfig } from "@/lib/env";
import { processFacebookWebhookPost } from "@/lib/facebook/service";
import { getFacebookRuntimeConfig } from "@/lib/facebook/settings";
import { verifyMetaWebhookSignature } from "@/lib/whatsapp/webhook";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const mode = sp.get("hub.mode");
  const token = sp.get("hub.verify_token");
  const challenge = sp.get("hub.challenge");

  const fbCfg = await getFacebookRuntimeConfig().catch(() => null);
  const waCfg = getWhatsAppConfig();
  const expectedVerifyToken = (
    fbCfg?.verifyToken ||
    waCfg.verifyToken ||
    ""
  ).trim();

  if (
    mode === "subscribe" &&
    expectedVerifyToken.length > 0 &&
    token === expectedVerifyToken &&
    challenge !== null
  ) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return NextResponse.json(
    { error: "Facebook webhook verification failed." },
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
    const result = await processFacebookWebhookPost(payload);
    return NextResponse.json(
      {
        status: "ok",
        received: true,
        ...result,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[POST /api/webhooks/facebook] Error:", error);
    // Acknowledge 200 to prevent Meta from repeatedly disabling webhook on transient errors
    return NextResponse.json(
      {
        status: "ok",
        received: true,
        warning: "Processed with partial error.",
      },
      { status: 200 },
    );
  }
}
