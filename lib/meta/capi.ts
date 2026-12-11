import crypto from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, notLike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { metaEventOutbox, type MetaOutboxStatus } from "@/db/schema";
import { getMetaConfig, getStoreUrl } from "@/lib/env";
import { normalizeBdPhone, toMetaBdPhone } from "@/lib/validation";

const META_GRAPH_VERSION = "v21.0";
export const PROCESSING_LEASE_PREFIX = "__PROCESSING__:";
const PROCESSING_LEASE_MS = 60_000;
export const DEFAULT_MAX_META_ATTEMPTS = 10;
export const DEFAULT_CAPI_CONTENT_ID = "ayat-premium-hearing-aid";
export const DEFAULT_CAPI_OFFER_VALUE = 2490;

export type MetaEventName =
  | "Purchase"
  | "Lead"
  | "AddPaymentInfo"
  | "InitiateCheckout"
  | "ViewContent"
  | "Contact"
  | "PageView";

export type MetaActionSource =
  | "website"
  | "business_messaging"
  | "chat"
  | "other";

export interface MetaCapiEventInput {
  eventName?: MetaEventName;
  eventId: string;
  eventTimeUnix: number;
  actionSource?: MetaActionSource;
  messagingChannel?: "whatsapp";
  eventSourceUrl?: string | null;
  phone?: string | null;
  customerName?: string | null;
  district?: string | null;
  fullAddress?: string | null;
  externalId?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  ctwaClid?: string | null;
  value?: number;
  productSlug?: string;
  quantity?: number;
}

export interface MetaPurchaseEventInput {
  eventId: string;
  eventTimeUnix: number;
  actionSource?: MetaActionSource;
  messagingChannel?: "whatsapp";
  eventSourceUrl?: string | null;
  phone: string;
  customerName?: string | null;
  district?: string | null;
  fullAddress?: string | null;
  externalId?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  ctwaClid?: string | null;
  value: number;
  productSlug: string;
  quantity: number;
}

export interface MetaCapiEventPayload {
  event_name: MetaEventName;
  event_time: number;
  event_id: string;
  action_source: MetaActionSource;
  messaging_channel?: "whatsapp";
  event_source_url?: string;
  user_data: {
    ph?: [string];
    fn?: [string];
    ln?: [string];
    ct?: [string];
    country: [string];
    external_id?: [string];
    client_ip_address?: string;
    client_user_agent?: string;
    fbp?: string;
    fbc?: string;
    ctwa_clid?: string;
  };
  custom_data?: {
    currency: "BDT";
    value: number;
    content_ids: [string];
    content_type: "product";
    num_items?: number;
  };
}

export interface OutboxRecordSnapshot {
  id: number;
  event_id: string;
  payload_json: string;
  status: MetaOutboxStatus;
  attempts: number;
  last_error: string | null;
}

export interface OutboxRepository {
  claimForProcessing(
    outboxId: number,
    nowIso: string,
    leaseUntilIso: string,
    maxAttempts?: number,
  ): Promise<
    | { claimed: true; row: OutboxRecordSnapshot }
    | { claimed: false; currentStatus: MetaOutboxStatus | null }
  >;
  markSent(outboxId: number, sentAt: Date): Promise<void>;
  markFailed(outboxId: number, errorMessage: string): Promise<void>;
  listRetryCandidates(
    limit: number,
    nowIso: string,
    maxAttempts: number,
  ): Promise<number[]>;
}

export interface MetaCapiRuntimeDeps {
  repo?: OutboxRepository;
  fetchFn?: typeof fetch;
  metaConfig?: () => {
    pixelId: string;
    accessToken: string;
    testEventCode: string;
  };
}

const inFlightOutboxDispatches = new Map<number, Promise<boolean>>();

export function isOutboxProcessingLease(
  lastError: string | null | undefined,
): boolean {
  return typeof lastError === "string" && lastError.startsWith(PROCESSING_LEASE_PREFIX);
}

export function sanitizeOutboxErrorForUi(
  lastError: string | null | undefined,
): string | null {
  if (!lastError) return null;
  if (isOutboxProcessingLease(lastError)) {
    return "Dispatch in progress...";
  }
  return lastError;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

const BD_CITY_ALIASES: Array<[RegExp, string]> = [
  [/ঢাকা|উত্তরা|মিরপুর|ধানমন্ডি|গুলশান|বনানী|বাড্ডা|মোহাম্মদপুর|যাত্রাবাড়ী|যাত্রাবাড়ী|সাভার|কেরানীগঞ্জ|\bdhaka\b|\buttara\b|\bmirpur\b|\bdhanmondi\b|\bgulshan\b|\bsavar\b/i, "dhaka"],
  [/চট্টগ্রাম|চকবাজার|\bchattogram\b|\bchittagong\b/i, "chattogram"],
  [/সিলেট|\bsylhet\b/i, "sylhet"],
  [/রাজশাহী|\brajshahi\b/i, "rajshahi"],
  [/খুলনা|\bkhulna\b/i, "khulna"],
  [/বরিশাল|\bbarishal\b|\bbarisal\b/i, "barishal"],
  [/রংপুর|\brangpur\b/i, "rangpur"],
  [/ময়মনসিংহ|ময়মনসিংহ|\bmymensingh\b/i, "mymensingh"],
  [/কুমিল্লা|\bcumilla\b|\bcomilla\b/i, "cumilla"],
  [/গাজীপুর|\bgazipur\b/i, "gazipur"],
  [/নারায়ণগঞ্জ|নারায়ণগঞ্জ|\bnarayanganj\b/i, "narayanganj"],
  [/বগুড়া|বগুড়া|\bbogura\b|\bbogra\b/i, "bogura"],
  [/যশোর|\bjashore\b|\bjessore\b/i, "jashore"],
  [/কক্সবাজার|\bcox'?s?\s*bazar\b/i, "coxs bazar"],
  [/টাঙ্গাইল|\btangail\b/i, "tangail"],
  [/ফরিদপুর|\bfaridpur\b/i, "faridpur"],
  [/নরসিংদী|\bnarsingdi\b/i, "narsingdi"],
  [/পাবনা|\bpabna\b/i, "pabna"],
  [/দিনাজপুর|\bdinajpur\b/i, "dinajpur"],
  [/নোয়াখালী|নোয়াখালী|\bnoakhali\b/i, "noakhali"],
  [/ফেনী|\bfeni\b/i, "feni"],
  [/ব্রাহ্মণবাড়িয়া|ব্রাহ্মণবাড়িয়া|\bbrahmanbaria\b/i, "brahmanbaria"],
  [/চাঁদপুর|\bchandpur\b/i, "chandpur"],
  [/কুষ্টিয়া|কুষ্টিয়া|\bkushtia\b/i, "kushtia"],
  [/হবিগঞ্জ|\bhabiganj\b/i, "habiganj"],
  [/মৌলভীবাজার|\bmoulvibazar\b/i, "moulvibazar"],
  [/সুনামগঞ্জ|\bsunamganj\b/i, "sunamganj"],
  [/জামালপুর|\bjamalpur\b/i, "jamalpur"],
  [/কিশোরগঞ্জ|\bkishoreganj\b/i, "kishoreganj"],
  [/মানিকগঞ্জ|\bmanikganj\b/i, "manikganj"],
  [/মুন্সীগঞ্জ|\bmunshiganj\b/i, "munshiganj"],
  [/সাতক্ষীরা|\bsatkhira\b/i, "satkhira"],
  [/বাগেরহাট|\bbagerhat\b/i, "bagerhat"],
  [/পটুয়াখালী|পটুয়াখালী|\bpatuakhali\b/i, "patuakhali"],
  [/সিরাজগঞ্জ|\bsirajganj\b/i, "sirajganj"],
  [/নাটোর|\bnatore\b/i, "natore"],
  [/নওগাঁ|\bnaogaon\b/i, "naogaon"],
  [/গাইবান্ধা|\bgaibandha\b/i, "gaibandha"],
  [/লক্ষ্মীপুর|\blakshmipur\b/i, "lakshmipur"],
];

export function splitCustomerName(fullName?: string | null): {
  fn: string | null;
  ln: string | null;
} {
  const cleaned = (fullName ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return { fn: null, ln: null };

  const parts = cleaned.split(" ").filter(Boolean);
  if (parts.length === 0) return { fn: null, ln: null };
  if (parts.length === 1) {
    return { fn: parts[0]!.toLowerCase(), ln: null };
  }

  return {
    fn: parts[0]!.toLowerCase(),
    ln: parts.slice(1).join(" ").toLowerCase(),
  };
}

export function extractDistrictCity(
  district?: string | null,
  fullAddress?: string | null,
): string | null {
  const rawDistrict = (district ?? "").trim();
  const rawAddress = (fullAddress ?? "").trim();
  const combined = `${rawDistrict} ${rawAddress}`.trim();

  if (combined) {
    for (const [pattern, canonical] of BD_CITY_ALIASES) {
      if (pattern.test(combined)) {
        return canonical;
      }
    }
  }

  if (rawDistrict.length >= 2) {
    return rawDistrict.toLowerCase();
  }

  if (rawAddress) {
    const segments = rawAddress
      .split(/[,।\-/|]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const tail = segments[segments.length - 1];
    if (tail) {
      return tail.toLowerCase().slice(0, 80);
    }
  }

  return null;
}

export function buildMetaCapiEventPayload(
  input: MetaCapiEventInput,
): MetaCapiEventPayload {
  const eventName: MetaEventName = input.eventName ?? "Purchase";
  const actionSource: MetaActionSource = input.actionSource ?? "website";

  const normalizedPhone = input.phone ? normalizeBdPhone(input.phone) : null;
  const metaPhone = normalizedPhone
    ? `88${normalizedPhone}`
    : input.phone?.trim()
      ? toMetaBdPhone(input.phone)
      : null;

  const userData: MetaCapiEventPayload["user_data"] = {
    country: [sha256Hex("bd")],
  };

  if (metaPhone) {
    userData.ph = [sha256Hex(metaPhone)];
  }

  const { fn, ln } = splitCustomerName(input.customerName);
  if (fn) {
    userData.fn = [sha256Hex(fn)];
  }
  if (ln) {
    userData.ln = [sha256Hex(ln)];
  }

  const city = extractDistrictCity(input.district, input.fullAddress);
  if (city) {
    userData.ct = [sha256Hex(city)];
  }

  const rawExternalId = input.externalId?.trim() || metaPhone || null;
  if (rawExternalId) {
    userData.external_id = [sha256Hex(rawExternalId)];
  }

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
  if (input.ctwaClid && input.ctwaClid.trim()) {
    userData.ctwa_clid = input.ctwaClid.trim();
  }

  const payload: MetaCapiEventPayload = {
    event_name: eventName,
    event_time: input.eventTimeUnix,
    event_id: input.eventId,
    action_source: actionSource,
    user_data: userData,
  };

  if (eventName !== "PageView") {
    payload.custom_data = {
      currency: "BDT",
      value:
        typeof input.value === "number" && Number.isFinite(input.value)
          ? input.value
          : DEFAULT_CAPI_OFFER_VALUE,
      content_ids: [input.productSlug?.trim() || DEFAULT_CAPI_CONTENT_ID],
      content_type: "product",
      ...(typeof input.quantity === "number"
        ? { num_items: input.quantity }
        : eventName === "Purchase"
          ? { num_items: 1 }
          : {}),
    };
  }

  if (
    (actionSource === "business_messaging" || actionSource === "chat") &&
    input.messagingChannel === "whatsapp"
  ) {
    payload.messaging_channel = "whatsapp";
  }

  if (actionSource === "website") {
    payload.event_source_url =
      input.eventSourceUrl && input.eventSourceUrl.trim()
        ? input.eventSourceUrl.trim()
        : getStoreUrl();
  } else if (input.eventSourceUrl && input.eventSourceUrl.trim()) {
    payload.event_source_url = input.eventSourceUrl.trim();
  }

  return payload;
}

export function buildMetaPurchasePayload(
  input: MetaPurchaseEventInput,
): MetaCapiEventPayload & {
  custom_data: NonNullable<MetaCapiEventPayload["custom_data"]>;
} {
  const payload = buildMetaCapiEventPayload({
    ...input,
    eventName: "Purchase",
    productSlug: input.productSlug || DEFAULT_CAPI_CONTENT_ID,
    quantity: input.quantity ?? 1,
  });
  return {
    ...payload,
    custom_data: payload.custom_data!,
  };
}

export async function sendDirectMetaCapiEvent(
  eventPayload: MetaCapiEventPayload,
  deps?: MetaCapiRuntimeDeps,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return sendMetaGraphRequest(eventPayload, deps);
}

const drizzleOutboxRepo: OutboxRepository = {
  async claimForProcessing(outboxId, nowIso, leaseUntilIso, maxAttempts) {
    const nowMarker = `${PROCESSING_LEASE_PREFIX}${nowIso}`;
    const newMarker = `${PROCESSING_LEASE_PREFIX}${leaseUntilIso}`;

    const whereConditions = [
      eq(metaEventOutbox.id, outboxId),
      inArray(metaEventOutbox.status, ["pending", "failed"]),
      or(
        isNull(metaEventOutbox.last_error),
        notLike(metaEventOutbox.last_error, `${PROCESSING_LEASE_PREFIX}%`),
        lt(metaEventOutbox.last_error, nowMarker),
      ),
    ];

    if (typeof maxAttempts === "number") {
      whereConditions.push(lt(metaEventOutbox.attempts, maxAttempts));
    }

    const [claimRes] = await db
      .update(metaEventOutbox)
      .set({
        attempts: sql`${metaEventOutbox.attempts} + 1`,
        last_error: newMarker,
      })
      .where(and(...whereConditions));

    const rows = await db
      .select({
        id: metaEventOutbox.id,
        event_id: metaEventOutbox.event_id,
        payload_json: metaEventOutbox.payload_json,
        status: metaEventOutbox.status,
        attempts: metaEventOutbox.attempts,
        last_error: metaEventOutbox.last_error,
      })
      .from(metaEventOutbox)
      .where(eq(metaEventOutbox.id, outboxId))
      .limit(1);

    const row = rows[0];
    if (!row || claimRes.affectedRows === 0) {
      return {
        claimed: false,
        currentStatus: row?.status ?? null,
      };
    }

    return {
      claimed: true,
      row,
    };
  },

  async markSent(outboxId, sentAt) {
    await db
      .update(metaEventOutbox)
      .set({
        status: "sent",
        last_error: null,
        sent_at: sentAt,
      })
      .where(eq(metaEventOutbox.id, outboxId));
  },

  async markFailed(outboxId, errorMessage) {
    await db
      .update(metaEventOutbox)
      .set({
        status: "failed",
        last_error: errorMessage,
      })
      .where(eq(metaEventOutbox.id, outboxId));
  },

  async listRetryCandidates(limit, nowIso, maxAttempts) {
    const nowMarker = `${PROCESSING_LEASE_PREFIX}${nowIso}`;
    const rows = await db
      .select({ id: metaEventOutbox.id })
      .from(metaEventOutbox)
      .where(
        and(
          inArray(metaEventOutbox.status, ["pending", "failed"]),
          lt(metaEventOutbox.attempts, maxAttempts),
          or(
            isNull(metaEventOutbox.last_error),
            notLike(metaEventOutbox.last_error, `${PROCESSING_LEASE_PREFIX}%`),
            lt(metaEventOutbox.last_error, nowMarker),
          ),
        ),
      )
      .orderBy(asc(metaEventOutbox.created_at))
      .limit(limit);

    return rows.map((row) => row.id);
  },
};

async function sendMetaGraphRequest(
  eventPayload: MetaCapiEventPayload,
  deps?: MetaCapiRuntimeDeps,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { pixelId, accessToken, testEventCode } = (
    deps?.metaConfig ?? getMetaConfig
  )();

  if (!pixelId || !accessToken) {
    return {
      ok: false,
      error: "META_PIXEL_ID or META_CAPI_ACCESS_TOKEN is not configured.",
    };
  }

  const fetchImpl = deps?.fetchFn ?? fetch;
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
    const response = await fetchImpl(endpoint, {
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
    const message =
      error instanceof Error ? error.message : "Unknown Meta CAPI network error";
    return { ok: false, error: message.slice(0, 500) };
  }
}

async function executeOutboxDispatch(
  outboxId: number,
  options?: { maxAttempts?: number; deps?: MetaCapiRuntimeDeps },
): Promise<boolean> {
  const repo = options?.deps?.repo ?? drizzleOutboxRepo;
  const now = Date.now();
  const claim = await repo.claimForProcessing(
    outboxId,
    new Date(now).toISOString(),
    new Date(now + PROCESSING_LEASE_MS).toISOString(),
    options?.maxAttempts,
  );

  if (!claim.claimed) {
    return claim.currentStatus === "sent";
  }

  try {
    let parsedPayload: MetaCapiEventPayload;
    try {
      parsedPayload = JSON.parse(claim.row.payload_json) as MetaCapiEventPayload;
    } catch {
      await repo.markFailed(outboxId, "Invalid payload_json stored in outbox.");
      return false;
    }

    const result = await sendMetaGraphRequest(parsedPayload, options?.deps);
    if (result.ok) {
      await repo.markSent(outboxId, new Date());
      return true;
    }

    await repo.markFailed(outboxId, result.error);
    return false;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unexpected outbox dispatch error";
    await repo.markFailed(outboxId, message.slice(0, 500));
    return false;
  }
}

export async function dispatchMetaOutboxById(
  outboxId: number,
  options?: { maxAttempts?: number; deps?: MetaCapiRuntimeDeps },
): Promise<boolean> {
  // Only share in-flight promises for the default production repository
  const useInProcessGuard = !options?.deps?.repo;
  if (useInProcessGuard) {
    const existingPromise = inFlightOutboxDispatches.get(outboxId);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const runPromise = executeOutboxDispatch(outboxId, options).finally(() => {
    if (useInProcessGuard) {
      inFlightOutboxDispatches.delete(outboxId);
    }
  });

  if (useInProcessGuard) {
    inFlightOutboxDispatches.set(outboxId, runPromise);
  }

  return runPromise;
}

export async function retryPendingMetaEvents(
  limit = 25,
  deps?: MetaCapiRuntimeDeps,
): Promise<{
  processed: number;
  sent: number;
  failed: number;
}> {
  const repo = deps?.repo ?? drizzleOutboxRepo;
  const candidateIds = await repo.listRetryCandidates(
    limit,
    new Date().toISOString(),
    DEFAULT_MAX_META_ATTEMPTS,
  );

  let sent = 0;
  let failed = 0;

  for (const outboxId of candidateIds) {
    const ok = await dispatchMetaOutboxById(outboxId, {
      maxAttempts: DEFAULT_MAX_META_ATTEMPTS,
      deps,
    });
    if (ok) {
      sent += 1;
    } else {
      failed += 1;
    }
  }

  return {
    processed: candidateIds.length,
    sent,
    failed,
  };
}
