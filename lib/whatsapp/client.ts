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

export interface UploadWhatsAppMediaParams {
  buffer: ArrayBuffer | Uint8Array;
  mimeType: string;
  fileName: string;
  phoneNumberId: string;
  accessToken: string;
  fetchFn?: typeof fetch;
}

export type UploadWhatsAppMediaResult =
  | { ok: true; mediaId: string }
  | { ok: false; error: string; statusCode: number };

/**
 * Streams an in-memory file buffer directly to Meta WhatsApp Cloud API `/media`.
 * No file is ever written to the local server filesystem.
 */
export async function uploadMediaToWhatsAppCloud(
  params: UploadWhatsAppMediaParams,
): Promise<UploadWhatsAppMediaResult> {
  const { buffer, mimeType, fileName, phoneNumberId, accessToken, fetchFn } =
    params;

  if (!phoneNumberId || !accessToken) {
    return {
      ok: false,
      error:
        "WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/media`;

  try {
    const arrayCopy =
      buffer instanceof Uint8Array
        ? new Uint8Array(buffer)
        : new Uint8Array(buffer);
    const blob = new Blob([arrayCopy], { type: mimeType });
    const formData = new FormData();
    formData.append("messaging_product", "whatsapp");
    formData.append("type", mimeType);
    formData.append("file", blob, fileName);

    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: formData,
      signal: AbortSignal.timeout(45_000),
    });

    const rawText = await response.text();
    let parsed: { id?: string; error?: { message?: string } } | null = null;
    try {
      parsed = JSON.parse(rawText) as {
        id?: string;
        error?: { message?: string };
      };
    } catch {
      parsed = null;
    }

    if (!response.ok || !parsed?.id) {
      const apiMsg =
        parsed?.error?.message ||
        rawText.slice(0, 300) ||
        `HTTP ${response.status}`;
      return {
        ok: false,
        error: `Meta Media Upload error: ${apiMsg}`,
        statusCode: 502,
      };
    }

    return { ok: true, mediaId: parsed.id.trim() };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Network error uploading media to Meta Cloud API.";
    return {
      ok: false,
      error: message.slice(0, 300),
      statusCode: 502,
    };
  }
}

export interface SendWhatsAppMediaParams {
  to: string;
  mediaType: "image" | "video";
  metaMediaId?: string | null;
  sourceUrl?: string | null;
  caption?: string | null;
  phoneNumberId: string;
  accessToken: string;
  fetchFn?: typeof fetch;
}

/**
 * Sends an image or video message via Meta WhatsApp Cloud API using either
 * the zero-disk `meta_media_id` or an HTTPS `source_url` fallback.
 */
export async function sendWhatsAppMediaMessage(
  params: SendWhatsAppMediaParams,
): Promise<SendWhatsAppResult> {
  const {
    to,
    mediaType,
    metaMediaId,
    sourceUrl,
    caption,
    phoneNumberId,
    accessToken,
    fetchFn,
  } = params;

  if (!phoneNumberId || !accessToken) {
    return {
      ok: false,
      error:
        "WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const trimmedMediaId = metaMediaId?.trim() || null;
  const trimmedUrl = sourceUrl?.trim() || null;

  if (!trimmedMediaId && !trimmedUrl) {
    return {
      ok: false,
      error: "No Meta media ID or HTTPS source URL is available for this item.",
      statusCode: 400,
    };
  }

  const mediaPayload: Record<string, string> = trimmedMediaId
    ? { id: trimmedMediaId }
    : { link: trimmedUrl as string };

  const cleanCaption = caption?.trim();
  if (cleanCaption) {
    mediaPayload.caption = cleanCaption.slice(0, 1024);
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
        type: mediaType,
        [mediaType]: mediaPayload,
      }),
      signal: AbortSignal.timeout(15_000),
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

    if (!response.ok) {
      const apiMsg =
        parsed?.error?.message ||
        rawText.slice(0, 300) ||
        `HTTP ${response.status}`;
      return {
        ok: false,
        error: `Meta WhatsApp API error: ${apiMsg}`,
        statusCode: 502,
      };
    }

    const waMessageId =
      parsed?.messages?.[0]?.id?.trim() ||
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
