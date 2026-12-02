import crypto from "node:crypto";
import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { metaEventOutbox } from "@/db/schema";
import { getMetaConfig, getStoreUrl } from "@/lib/env";
import { toMetaBdPhone } from "@/lib/validation";

const META_GRAPH_VERSION = "v21.0";

export interface MetaPurchaseEventInput {
  eventId: string;
  eventTimeUnix: number;
  eventSourceUrl?: string | null;
  phone: string;
  clientIp?: string | null;
  userAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  value: number;
  productSlug: string;
  quantity: number;
}

export interface MetaCapiEventPayload {
  event_name: "Purchase";
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url: string;
  user_data: {
    ph: [string];
    client_ip_address?: string;
    client_user_agent?: string;
    fbp?: string;
    fbc?: string;
  };
  custom_data: {
    currency: "BDT";
    value: number;
    content_ids: [string];
    content_type: "product";
    num_items: number;
  };
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

export function buildMetaPurchasePayload(
  input: MetaPurchaseEventInput,
): MetaCapiEventPayload {
  const metaPhone = toMetaBdPhone(input.phone);
  const hashedPhone = sha256Hex(metaPhone);

  const userData: MetaCapiEventPayload["user_data"] = {
    ph: [hashedPhone],
  };

  if (input.clientIp && input.clientIp.trim()) {
    userData.client_ip_address = input.clientIp.trim();
  }
  if (input.userAgent && input.userAgent.trim()) {
    userData.client_user_agent = input.userAgent.trim();
  }
  if (input.fbp && input.fbp.trim()) {
    userData.fbp = input.fbp.trim();
  }
  if (input.fbc && input.fbc.trim()) {
    userData.fbc = input.fbc.trim();
  }

  return {
    event_name: "Purchase",
    event_time: input.eventTimeUnix,
    event_id: input.eventId,
    action_source: "website",
    event_source_url:
      input.eventSourceUrl && input.eventSourceUrl.trim()
        ? input.eventSourceUrl.trim()
        : getStoreUrl(),
    user_data: userData,
    custom_data: {
      currency: "BDT",
      value: input.value,
      content_ids: [input.productSlug],
      content_type: "product",
      num_items: input.quantity,
    },
  };
}

async function sendMetaGraphRequest(
  eventPayload: MetaCapiEventPayload,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { pixelId, accessToken, testEventCode } = getMetaConfig();

  if (!pixelId || !accessToken) {
    return {
      ok: false,
      error: "META_PIXEL_ID or META_CAPI_ACCESS_TOKEN is not configured.",
    };
  }

  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(pixelId)}/events`;
  const requestBody: {
    data: [MetaCapiEventPayload];
    access_token: string;
    test_event_code?: string;
  } = {
    data: [eventPayload],
    access_token: accessToken,
  };

  if (testEventCode) {
    requestBody.test_event_code = testEventCode;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(10_000),
    });

    const responseText = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        error: `Meta HTTP ${response.status}: ${responseText.slice(0, 500)}`,
      };
    }

    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Meta CAPI network error";
    return { ok: false, error: message.slice(0, 500) };
  }
}

export async function dispatchMetaOutboxById(outboxId: number): Promise<boolean> {
  const rows = await db
    .select()
    .from(metaEventOutbox)
    .where(eq(metaEventOutbox.id, outboxId))
    .limit(1);

  const row = rows[0];
  if (!row || row.status === "sent") {
    return row?.status === "sent";
  }

  let parsedPayload: MetaCapiEventPayload;
  try {
    parsedPayload = JSON.parse(row.payload_json) as MetaCapiEventPayload;
  } catch {
    await db
      .update(metaEventOutbox)
      .set({
        status: "failed",
        attempts: row.attempts + 1,
        last_error: "Invalid payload_json stored in outbox.",
      })
      .where(eq(metaEventOutbox.id, outboxId));
    return false;
  }

  const result = await sendMetaGraphRequest(parsedPayload);

  if (result.ok) {
    await db
      .update(metaEventOutbox)
      .set({
        status: "sent",
        attempts: row.attempts + 1,
        last_error: null,
        sent_at: new Date(),
      })
      .where(eq(metaEventOutbox.id, outboxId));
    return true;
  }

  await db
    .update(metaEventOutbox)
    .set({
      status: "failed",
      attempts: row.attempts + 1,
      last_error: result.error,
    })
    .where(eq(metaEventOutbox.id, outboxId));

  return false;
}

export async function retryPendingMetaEvents(limit = 25): Promise<{
  processed: number;
  sent: number;
  failed: number;
}> {
  const candidates = await db
    .select({ id: metaEventOutbox.id })
    .from(metaEventOutbox)
    .where(
      and(
        inArray(metaEventOutbox.status, ["pending", "failed"]),
        lt(metaEventOutbox.attempts, 10),
      ),
    )
    .orderBy(asc(metaEventOutbox.created_at))
    .limit(limit);

  let sent = 0;
  let failed = 0;

  for (const item of candidates) {
    const ok = await dispatchMetaOutboxById(item.id);
    if (ok) {
      sent += 1;
    } else {
      failed += 1;
    }
  }

  return {
    processed: candidates.length,
    sent,
    failed,
  };
}
