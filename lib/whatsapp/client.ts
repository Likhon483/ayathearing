const META_GRAPH_VERSION = "v21.0";

export interface SendWhatsAppTextParams {
  to: string;
  body: string;
  phoneNumberId: string;
  accessToken: string;
  fetchFn?: typeof fetch;
}

export type SendWhatsAppResult =
  | { ok: true; waMessageId: string }
  | { ok: false; error: string; statusCode: number };

export async function sendWhatsAppTextMessage(
  params: SendWhatsAppTextParams,
): Promise<SendWhatsAppResult> {
  const { to, body, phoneNumberId, accessToken, fetchFn } = params;

  if (!phoneNumberId || !accessToken) {
    return {
      ok: false,
      error:
        "WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;

  try {
    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: {
          preview_url: false,
          body,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await response.text();
    let parsed: {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    } | null = null;
    try {
      parsed = JSON.parse(rawText) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
    } catch {
      parsed = null;
    }

    const parsedBody = parsed;

    if (!response.ok) {
      const apiMsg =
        parsedBody?.error?.message ||
        rawText.slice(0, 300) ||
        `HTTP ${response.status}`;
      return {
        ok: false,
        error: `Meta WhatsApp API error: ${apiMsg}`,
        statusCode: 502,
      };
    }

    const waMessageId =
      parsedBody?.messages?.[0]?.id?.trim() ||
      `wamid.out_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    return { ok: true, waMessageId };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Network error reaching WhatsApp Cloud API.";
    return {
      ok: false,
      error: message.slice(0, 300),
      statusCode: 502,
    };
  }
}
