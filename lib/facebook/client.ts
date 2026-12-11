const META_GRAPH_VERSION = "v21.0";

export type FacebookGraphSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string; statusCode: number };

export async function sendMessengerTextMessage(params: {
  recipientPsid: string;
  text: string;
  pageAccessToken: string;
  fetchFn?: typeof fetch;
}): Promise<FacebookGraphSendResult> {
  const { recipientPsid, text, pageAccessToken, fetchFn } = params;

  if (!pageAccessToken.trim()) {
    return {
      ok: false,
      error: "FACEBOOK_PAGE_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/me/messages`;

  try {
    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pageAccessToken.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipient: { id: recipientPsid },
        messaging_type: "RESPONSE",
        message: { text },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await response.text();
    let parsed: { message_id?: string; error?: { message?: string } } | null =
      null;
    try {
      parsed = JSON.parse(rawText) as {
        message_id?: string;
        error?: { message?: string };
      };
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      return {
        ok: false,
        error: `Messenger API error: ${parsed?.error?.message || rawText.slice(0, 260) || `HTTP ${response.status}`}`,
        statusCode: 502,
      };
    }

    return {
      ok: true,
      messageId:
        parsed?.message_id?.trim() ||
        `fbm.out_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message.slice(0, 260)
          : "Network error calling Messenger API.",
      statusCode: 502,
    };
  }
}

export async function sendMessengerMediaMessage(params: {
  recipientPsid: string;
  mediaType: "image" | "video";
  sourceUrl?: string | null;
  metaMediaId?: string | null;
  whatsappAccessToken?: string | null;
  pageAccessToken: string;
  fetchFn?: typeof fetch;
}): Promise<FacebookGraphSendResult> {
  const {
    recipientPsid,
    mediaType,
    sourceUrl,
    metaMediaId,
    whatsappAccessToken,
    pageAccessToken,
    fetchFn,
  } = params;

  if (!pageAccessToken.trim()) {
    return {
      ok: false,
      error: "FACEBOOK_PAGE_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/me/messages`;
  const cleanUrl = sourceUrl?.trim() || null;

  if (cleanUrl) {
    try {
      const response = await impl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pageAccessToken.trim()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipient: { id: recipientPsid },
          messaging_type: "RESPONSE",
          message: {
            attachment: {
              type: mediaType,
              payload: {
                url: cleanUrl,
                is_reusable: true,
              },
            },
          },
        }),
        signal: AbortSignal.timeout(15_000),
      });

      const rawText = await response.text();
      let parsed: { message_id?: string; error?: { message?: string } } | null =
        null;
      try {
        parsed = JSON.parse(rawText) as {
          message_id?: string;
          error?: { message?: string };
        };
      } catch {
        parsed = null;
      }

      if (!response.ok) {
        return {
          ok: false,
          error: `Messenger media API error: ${parsed?.error?.message || rawText.slice(0, 240) || `HTTP ${response.status}`}`,
          statusCode: 502,
        };
      }

      return {
        ok: true,
        messageId:
          parsed?.message_id?.trim() ||
          `fbm.media_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message.slice(0, 240)
            : "Network error sending Messenger media.",
        statusCode: 502,
      };
    }
  }

  // Zero-disk fallback: stream WhatsApp media bytes in memory and attach directly to Messenger
  const waMediaId = metaMediaId?.trim();
  const waToken = whatsappAccessToken?.trim();
  if (!waMediaId || !waToken) {
    return {
      ok: false,
      error:
        "This Media Vault item has no HTTPS URL and cannot be streamed to Messenger without WhatsApp credentials. Add an HTTPS URL in Media Library to share on Messenger.",
      statusCode: 400,
    };
  }

  try {
    const metaLookup = await impl(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(waMediaId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${waToken}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const metaJson = (await metaLookup.json().catch(() => ({}))) as {
      url?: string;
      mime_type?: string;
    };
    if (!metaLookup.ok || !metaJson.url) {
      return {
        ok: false,
        error:
          "Could not resolve Meta media stream URL. Please add an HTTPS URL on this media item for Messenger delivery.",
        statusCode: 502,
      };
    }

    const fileRes = await impl(metaJson.url, {
      method: "GET",
      headers: { Authorization: `Bearer ${waToken}` },
      signal: AbortSignal.timeout(25_000),
    });
    if (!fileRes.ok) {
      return {
        ok: false,
        error: `Failed downloading Meta media stream (${fileRes.status}).`,
        statusCode: 502,
      };
    }

    const bytes = new Uint8Array(await fileRes.arrayBuffer());
    const mime =
      metaJson.mime_type || (mediaType === "video" ? "video/mp4" : "image/jpeg");
    const ext = mediaType === "video" ? "mp4" : "jpg";

    const formData = new FormData();
    formData.append("recipient", JSON.stringify({ id: recipientPsid }));
    formData.append("messaging_type", "RESPONSE");
    formData.append(
      "message",
      JSON.stringify({
        attachment: {
          type: mediaType,
          payload: { is_reusable: true },
        },
      }),
    );
    formData.append(
      "filedata",
      new Blob([bytes], { type: mime }),
      `ayat-media.${ext}`,
    );

    const uploadRes = await impl(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${pageAccessToken.trim()}` },
      body: formData,
      signal: AbortSignal.timeout(30_000),
    });

    const rawText = await uploadRes.text();
    let parsed: { message_id?: string; error?: { message?: string } } | null =
      null;
    try {
      parsed = JSON.parse(rawText) as {
        message_id?: string;
        error?: { message?: string };
      };
    } catch {
      parsed = null;
    }

    if (!uploadRes.ok) {
      return {
        ok: false,
        error: `Messenger media stream error: ${parsed?.error?.message || rawText.slice(0, 240) || `HTTP ${uploadRes.status}`}`,
        statusCode: 502,
      };
    }

    return {
      ok: true,
      messageId:
        parsed?.message_id?.trim() ||
        `fbm.media_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message.slice(0, 240)
          : "Network error streaming Messenger media.",
      statusCode: 502,
    };
  }
}

export async function postFacebookCommentReply(params: {
  commentId: string;
  message: string;
  pageAccessToken: string;
  fetchFn?: typeof fetch;
}): Promise<FacebookGraphSendResult> {
  const { commentId, message, pageAccessToken, fetchFn } = params;

  if (!pageAccessToken.trim()) {
    return {
      ok: false,
      error: "FACEBOOK_PAGE_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(commentId)}/comments`;

  try {
    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pageAccessToken.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(10_000),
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

    if (!response.ok) {
      return {
        ok: false,
        error: `FB Comment API error: ${parsed?.error?.message || rawText.slice(0, 240) || `HTTP ${response.status}`}`,
        statusCode: 502,
      };
    }

    return {
      ok: true,
      messageId: parsed?.id?.trim() || `fb_reply_${commentId}`,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message.slice(0, 240)
          : "Network error posting Facebook comment reply.",
      statusCode: 502,
    };
  }
}

export async function sendFacebookPrivateReply(params: {
  pageId: string;
  commentId: string;
  text: string;
  pageAccessToken: string;
  fetchFn?: typeof fetch;
}): Promise<FacebookGraphSendResult> {
  const { pageId, commentId, text, pageAccessToken, fetchFn } = params;

  if (!pageAccessToken.trim()) {
    return {
      ok: false,
      error: "FACEBOOK_PAGE_ACCESS_TOKEN is not configured.",
      statusCode: 400,
    };
  }

  const targetPageId = pageId.trim() || "me";
  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(targetPageId)}/messages`;

  try {
    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pageAccessToken.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipient: { comment_id: commentId },
        message: { text },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await response.text();
    let parsed: { message_id?: string; error?: { message?: string } } | null =
      null;
    try {
      parsed = JSON.parse(rawText) as {
        message_id?: string;
        error?: { message?: string };
      };
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      return {
        ok: false,
        error: `FB Private DM error: ${parsed?.error?.message || rawText.slice(0, 240) || `HTTP ${response.status}`}`,
        statusCode: 502,
      };
    }

    return {
      ok: true,
      messageId: parsed?.message_id?.trim() || `fb_dm_${commentId}`,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message.slice(0, 240)
          : "Network error sending Facebook Private DM.",
      statusCode: 502,
    };
  }
}

export async function fetchMessengerUserProfile(params: {
  psid: string;
  pageAccessToken: string;
  fetchFn?: typeof fetch;
}): Promise<string | null> {
  const { psid, pageAccessToken, fetchFn } = params;
  if (!psid || !pageAccessToken.trim()) return null;

  const impl = fetchFn ?? fetch;
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(psid)}?fields=first_name,last_name`;

  try {
    const response = await impl(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${pageAccessToken.trim()}`,
      },
      signal: AbortSignal.timeout(6_000),
    });
    if (!response.ok) return null;

    const data = (await response.json()) as {
      first_name?: string;
      last_name?: string;
    };
    const combined = `${data.first_name ?? ""} ${data.last_name ?? ""}`
      .replace(/\s+/g, " ")
      .trim();
    return combined.length >= 2 ? combined.slice(0, 160) : null;
  } catch {
    return null;
  }
}
