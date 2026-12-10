import crypto from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, notLike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { metaEventOutbox, type MetaOutboxStatus } from "@/db/schema";
import { getMetaConfig, getStoreUrl } from "@/lib/env";
import { toMetaBdPhone } from "@/lib/validation";

const META_GRAPH_VERSION = "v21.0";
export const PROCESSING_LEASE_PREFIX = "__PROCESSING__:";
const PROCESSING_LEASE_MS = 60_000;
export const DEFAULT_MAX_META_ATTEMPTS = 10;

export type MetaActionSource = "website" | "chat" | "other";

export interface MetaPurchaseEventInput {
  eventId: string;
  eventTimeUnix: number;
  actionSource?: MetaActionSource;
  messagingChannel?: "whatsapp";
  eventSourceUrl?: string | null;
  phone: string;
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
  event_name: "Purchase";
  event_time: number;
  event_id: string;
  action_source: MetaActionSource;
  messaging_channel?: "whatsapp";
  event_source_url?: string;
  user_data: {
    ph: [string];
    client_ip_address?: string;
    client_user_agent?: string;
    fbp?: string;
    fbc?: string;
    ctwa_clid?: string;
  };
  custom_data: {
    currency: "BDT";
    value: number;
    content_ids: [string];
    content_type: "product";
    num_items: number;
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

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

export function buildMetaPurchasePayload(
  input: MetaPurchaseEventInput,
): MetaCapiEventPayload {
  const metaPhone = toMetaBdPhone(input.phone);
  const hashedPhone = sha256Hex(metaPhone);
  const actionSource: MetaActionSource = input.actionSource ?? "website";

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
  if (input.ctwaClid && input.ctwaClid.trim()) {
    userData.ctwa_clid = input.ctwaClid.trim();
  }

  const payload: MetaCapiEventPayload = {
    event_name: "Purchase",
    event_time: input.eventTimeUnix,
    event_id: input.eventId,
    action_source: actionSource,
    user_data: userData,
    custom_data: {
      currency: "BDT",
      value: input.value,
      content_ids: [input.productSlug],
      content_type: "product",
      num_items: input.quantity,
    },
  };

  if (actionSource === "chat" && input.messagingChannel === "whatsapp") {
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
