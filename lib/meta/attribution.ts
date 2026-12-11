import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { visitorAttributions, type VisitorAttributionRow } from "@/db/schema";
import { normalizeBdPhone } from "@/lib/validation";
import { withWhatsAppSchemaHealing } from "@/lib/whatsapp/schema-guard";

export interface VisitorAttributionRecord {
  sessionKey: string | null;
  phone: string | null;
  customerName: string | null;
  city: string | null;
  fbp: string | null;
  fbc: string | null;
  fbclid: string | null;
  clientIp: string | null;
  userAgent: string | null;
  sourceUrl: string | null;
  lastEventName: string | null;
  createdAt: Date;
}

const MAX_CACHE_ENTRIES = 500;
const ATTRIBUTION_WINDOW_MS = 2 * 60 * 60 * 1000;

const cacheByPhone = new Map<string, VisitorAttributionRecord>();
const cacheBySession = new Map<string, VisitorAttributionRecord>();
const cacheByIpUa = new Map<string, VisitorAttributionRecord>();

function trimCache<T>(map: Map<string, T>) {
  while (map.size > MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function ipUaKey(clientIp: string | null, userAgent: string | null): string | null {
  const ip = clientIp?.trim();
  if (!ip) return null;
  const ua = userAgent?.trim().slice(0, 180) ?? "";
  return `${ip}|${ua}`;
}

export function extractClientIpFromHeaders(headers: Headers): string | null {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }

  const clientIp = headers.get("x-client-ip")?.trim();
  if (clientIp) return clientIp.slice(0, 64);

  return null;
}

export interface SaveVisitorAttributionInput {
  sessionKey?: string | null;
  phone?: string | null;
  customerName?: string | null;
  city?: string | null;
  fbp?: string | null;
  fbc?: string | null;
  fbclid?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  sourceUrl?: string | null;
  lastEventName?: string | null;
}

function recordToCache(record: VisitorAttributionRecord) {
  if (record.phone) {
    cacheByPhone.delete(record.phone);
    cacheByPhone.set(record.phone, record);
    trimCache(cacheByPhone);
  }
  if (record.sessionKey) {
    cacheBySession.delete(record.sessionKey);
    cacheBySession.set(record.sessionKey, record);
    trimCache(cacheBySession);
  }
  const key = ipUaKey(record.clientIp, record.userAgent);
  if (key) {
    cacheByIpUa.delete(key);
    cacheByIpUa.set(key, record);
    trimCache(cacheByIpUa);
  }
}

export function clearVisitorAttributionMemoryCache() {
  cacheByPhone.clear();
  cacheBySession.clear();
  cacheByIpUa.clear();
}

function rowToRecord(row: VisitorAttributionRow): VisitorAttributionRecord {
  return {
    sessionKey: row.session_key,
    phone: row.phone,
    customerName: row.customer_name,
    city: row.city,
    fbp: row.fbp,
    fbc: row.fbc,
    fbclid: row.fbclid,
    clientIp: row.client_ip,
    userAgent: row.user_agent,
    sourceUrl: row.source_url,
    lastEventName: row.last_event_name,
    createdAt: row.created_at,
  };
}

export async function saveVisitorAttribution(
  input: SaveVisitorAttributionInput,
  options: { persistDb?: boolean } = {},
): Promise<VisitorAttributionRecord> {
  const normalizedPhone = input.phone ? normalizeBdPhone(input.phone) : null;
  const sessionKey = input.sessionKey?.trim().slice(0, 128) || null;
  const existingSession = sessionKey ? cacheBySession.get(sessionKey) : undefined;
  const existingPhone = normalizedPhone
    ? cacheByPhone.get(normalizedPhone)
    : undefined;

  const merged: VisitorAttributionRecord = {
    sessionKey,
    phone: normalizedPhone ?? existingSession?.phone ?? null,
    customerName:
      input.customerName?.trim().slice(0, 160) ||
      existingPhone?.customerName ||
      existingSession?.customerName ||
      null,
    city:
      input.city?.trim().slice(0, 100) ||
      existingPhone?.city ||
      existingSession?.city ||
      null,
    fbp:
      input.fbp?.trim().slice(0, 255) ||
      existingPhone?.fbp ||
      existingSession?.fbp ||
      null,
    fbc:
      input.fbc?.trim().slice(0, 255) ||
      existingPhone?.fbc ||
      existingSession?.fbc ||
      null,
    fbclid:
      input.fbclid?.trim().slice(0, 255) ||
      existingPhone?.fbclid ||
      existingSession?.fbclid ||
      null,
    clientIp:
      input.clientIp?.trim().slice(0, 64) ||
      existingPhone?.clientIp ||
      existingSession?.clientIp ||
      null,
    userAgent:
      input.userAgent?.trim().slice(0, 500) ||
      existingPhone?.userAgent ||
      existingSession?.userAgent ||
      null,
    sourceUrl:
      input.sourceUrl?.trim().slice(0, 500) ||
      existingPhone?.sourceUrl ||
      existingSession?.sourceUrl ||
      null,
    lastEventName:
      input.lastEventName?.trim().slice(0, 40) ||
      existingSession?.lastEventName ||
      null,
    createdAt: new Date(),
  };

  recordToCache(merged);

  if (options.persistDb !== false) {
    try {
      await withWhatsAppSchemaHealing(async () => {
        if (merged.sessionKey) {
          const [existingRow] = await db
            .select()
            .from(visitorAttributions)
            .where(eq(visitorAttributions.session_key, merged.sessionKey))
            .orderBy(desc(visitorAttributions.id))
            .limit(1);

          if (existingRow) {
            await db
              .update(visitorAttributions)
              .set({
                phone: merged.phone ?? existingRow.phone,
                customer_name: merged.customerName ?? existingRow.customer_name,
                city: merged.city ?? existingRow.city,
                fbp: merged.fbp ?? existingRow.fbp,
                fbc: merged.fbc ?? existingRow.fbc,
                fbclid: merged.fbclid ?? existingRow.fbclid,
                client_ip: merged.clientIp ?? existingRow.client_ip,
                user_agent: merged.userAgent ?? existingRow.user_agent,
                source_url: merged.sourceUrl ?? existingRow.source_url,
                last_event_name:
                  merged.lastEventName ?? existingRow.last_event_name,
              })
              .where(eq(visitorAttributions.id, existingRow.id));
            return;
          }
        }

        await db.insert(visitorAttributions).values({
          session_key: merged.sessionKey,
          phone: merged.phone,
          customer_name: merged.customerName,
          city: merged.city,
          fbp: merged.fbp,
          fbc: merged.fbc,
          fbclid: merged.fbclid,
          client_ip: merged.clientIp,
          user_agent: merged.userAgent,
          source_url: merged.sourceUrl,
          last_event_name: merged.lastEventName,
        });
      });
    } catch (error) {
      console.warn(
        "[visitor-attribution] DB persistence skipped:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return merged;
}

export async function lookupVisitorAttribution(params: {
  phone?: string | null;
  sessionKey?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  queryDb?: boolean;
}): Promise<VisitorAttributionRecord | null> {
  const normalizedPhone = params.phone ? normalizeBdPhone(params.phone) : null;
  const sessionKey = params.sessionKey?.trim() || null;

  if (normalizedPhone) {
    const cached = cacheByPhone.get(normalizedPhone);
    if (cached) return cached;
  }

  if (sessionKey) {
    const cached = cacheBySession.get(sessionKey);
    if (cached) return cached;
  }

  const key = ipUaKey(params.clientIp ?? null, params.userAgent ?? null);
  if (key) {
    const cached = cacheByIpUa.get(key);
    if (cached && Date.now() - cached.createdAt.getTime() <= ATTRIBUTION_WINDOW_MS) {
      return cached;
    }
  }

  if (params.queryDb === false) {
    return null;
  }

  try {
    return await withWhatsAppSchemaHealing(async () => {
      if (normalizedPhone) {
        const [byPhone] = await db
          .select()
          .from(visitorAttributions)
          .where(eq(visitorAttributions.phone, normalizedPhone))
          .orderBy(desc(visitorAttributions.id))
          .limit(1);
        if (byPhone) {
          const rec = rowToRecord(byPhone);
          recordToCache(rec);
          return rec;
        }
      }

      if (sessionKey) {
        const [bySession] = await db
          .select()
          .from(visitorAttributions)
          .where(eq(visitorAttributions.session_key, sessionKey))
          .orderBy(desc(visitorAttributions.id))
          .limit(1);
        if (bySession) {
          const rec = rowToRecord(bySession);
          recordToCache(rec);
          return rec;
        }
      }

      if (params.clientIp?.trim() && params.userAgent?.trim()) {
        const since = new Date(Date.now() - ATTRIBUTION_WINDOW_MS);
        const [byIpUa] = await db
          .select()
          .from(visitorAttributions)
          .where(
            and(
              eq(visitorAttributions.client_ip, params.clientIp.trim()),
              eq(visitorAttributions.user_agent, params.userAgent.trim()),
              gte(visitorAttributions.created_at, since),
            ),
          )
          .orderBy(desc(visitorAttributions.id))
          .limit(1);
        if (byIpUa) {
          const rec = rowToRecord(byIpUa);
          recordToCache(rec);
          return rec;
        }
      }

      return null;
    });
  } catch {
    return null;
  }
}
