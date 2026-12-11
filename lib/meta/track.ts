import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonWithCors } from "@/lib/cors";
import {
  extractClientIpFromHeaders,
  saveVisitorAttribution,
} from "@/lib/meta/attribution";
import {
  buildMetaCapiEventPayload,
  DEFAULT_CAPI_CONTENT_ID,
  DEFAULT_CAPI_OFFER_VALUE,
  sendDirectMetaCapiEvent,
  type MetaCapiRuntimeDeps,
  type MetaEventName,
} from "@/lib/meta/capi";
import { checkRateLimit } from "@/lib/rate-limit";
import { normalizeBdPhone } from "@/lib/validation";

const TRACK_EVENT_NAMES = [
  "PageView",
  "ViewContent",
  "InitiateCheckout",
  "Contact",
  "Lead",
  "AddPaymentInfo",
  "Purchase",
] as const;

const trackPayloadSchema = z.object({
  eventName: z.enum(TRACK_EVENT_NAMES),
  eventId: z.string().trim().min(1, "eventId is required").max(128),
  sourceUrl: z.string().trim().max(1000).optional().nullable(),
  fbp: z.string().trim().max(255).optional().nullable(),
  fbc: z.string().trim().max(255).optional().nullable(),
  fbclid: z.string().trim().max(255).optional().nullable(),
  sessionKey: z.string().trim().max(128).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  name: z.string().trim().max(160).optional().nullable(),
  city: z.string().trim().max(120).optional().nullable(),
  value: z.coerce.number().min(0).max(500000).optional(),
  productSlug: z.string().trim().max(120).optional().nullable(),
  quantity: z.coerce.number().int().min(1).max(20).optional(),
});

const MAX_SEEN_EVENTS = 2000;
const seenEventIds = new Set<string>();

function markEventSeen(eventId: string): boolean {
  if (seenEventIds.has(eventId)) {
    return false;
  }
  if (seenEventIds.size >= MAX_SEEN_EVENTS) {
    const oldest = seenEventIds.values().next().value;
    if (oldest !== undefined) {
      seenEventIds.delete(oldest);
    }
  }
  seenEventIds.add(eventId);
  return true;
}

export function clearMetaTrackDedupeCache() {
  seenEventIds.clear();
}

export interface HandleMetaTrackDeps {
  persistDb?: boolean;
  skipRateLimit?: boolean;
  capiDeps?: MetaCapiRuntimeDeps;
  dedupeSet?: Set<string>;
}

export async function handleMetaTrackPost(
  request: NextRequest,
  deps: HandleMetaTrackDeps = {},
) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonWithCors(
      request,
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 },
    );
  }

  const parsed = trackPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      {
        ok: false,
        error:
          parsed.error.issues[0]?.message ?? "Invalid Meta tracking payload.",
      },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const clientIp = extractClientIpFromHeaders(request.headers);
  const userAgent = request.headers.get("user-agent")?.trim() || null;

  if (!deps.skipRateLimit) {
    const rl = checkRateLimit(
      `meta_track:${clientIp ?? "unknown"}`,
      90,
      60_000,
    );
    if (!rl.allowed) {
      return jsonWithCors(
        request,
        { ok: false, error: "Rate limit exceeded." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }
  }

  const derivedFbc =
    data.fbc?.trim() ||
    (data.fbclid?.trim()
      ? `fb.1.${Date.now()}.${data.fbclid.trim()}`
      : null);

  const normalizedPhone = data.phone ? normalizeBdPhone(data.phone) : null;
  const sessionKey = data.sessionKey?.trim() || data.fbp?.trim() || null;

  await saveVisitorAttribution(
    {
      sessionKey,
      phone: normalizedPhone,
      customerName: data.name ?? null,
      city: data.city ?? null,
      fbp: data.fbp ?? null,
      fbc: derivedFbc,
      fbclid: data.fbclid ?? null,
      clientIp,
      userAgent,
      sourceUrl: data.sourceUrl ?? request.headers.get("referer"),
      lastEventName: data.eventName,
    },
    { persistDb: deps.persistDb !== false },
  );

  const isFresh = deps.dedupeSet
    ? !deps.dedupeSet.has(data.eventId) &&
      Boolean(deps.dedupeSet.add(data.eventId))
    : markEventSeen(data.eventId);

  if (!isFresh) {
    return jsonWithCors(
      request,
      {
        ok: true,
        deduplicated: true,
        capiSent: false,
        event_id: data.eventId,
        event_name: data.eventName,
      },
      { status: 200 },
    );
  }

  const capiPayload = buildMetaCapiEventPayload({
    eventName: data.eventName as MetaEventName,
    eventId: data.eventId,
    eventTimeUnix: Math.floor(Date.now() / 1000),
    actionSource: "website",
    eventSourceUrl: data.sourceUrl ?? request.headers.get("referer"),
    phone: normalizedPhone,
    customerName: data.name ?? null,
    district: data.city ?? null,
    externalId: normalizedPhone ?? sessionKey ?? data.fbp ?? null,
    clientIp,
    userAgent,
    fbp: data.fbp ?? null,
    fbc: derivedFbc,
    value:
      typeof data.value === "number" ? data.value : DEFAULT_CAPI_OFFER_VALUE,
    productSlug: data.productSlug?.trim() || DEFAULT_CAPI_CONTENT_ID,
    quantity: data.quantity,
  });

  const capiRes = await sendDirectMetaCapiEvent(capiPayload, deps.capiDeps);

  return jsonWithCors(
    request,
    {
      ok: true,
      deduplicated: false,
      capiSent: capiRes.ok,
      event_id: data.eventId,
      event_name: data.eventName,
      emqSignals: Object.keys(capiPayload.user_data),
      ...(capiRes.ok ? {} : { capiNote: capiRes.error }),
    },
    { status: 200 },
  );
}
