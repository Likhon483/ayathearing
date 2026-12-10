import crypto from "node:crypto";
import { normalizeWaPhone } from "@/lib/validation";

export interface InboundWhatsAppEvent {
  waMessageId: string;
  waPhone: string;
  customerName: string | null;
  body: string;
  ctwaClid: string | null;
  adId: string | null;
  headline: string | null;
  receivedAt: Date;
}

/**
 * Verifies Meta `X-Hub-Signature-256` (`sha256=<hex>`) HMAC-SHA256 signature
 * against the raw webhook request body using constant-time comparison.
 */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): boolean {
  if (!appSecret || !signatureHeader) {
    return false;
  }

  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith("sha256=")) {
    return false;
  }

  const providedHex = trimmed.slice(7).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");

  const providedBuf = Buffer.from(providedHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractMessageText(message: Record<string, unknown>): string {
  const type = asNonEmptyString(message.type) ?? "unknown";

  if (type === "text") {
    const textObj = asRecord(message.text);
    return asNonEmptyString(textObj?.body) ?? "[empty text]";
  }

  if (type === "interactive") {
    const interactive = asRecord(message.interactive);
    const buttonReply = asRecord(interactive?.button_reply);
    const listReply = asRecord(interactive?.list_reply);
    return (
      asNonEmptyString(buttonReply?.title) ??
      asNonEmptyString(listReply?.title) ??
      asNonEmptyString(buttonReply?.id) ??
      asNonEmptyString(listReply?.id) ??
      "[interactive message]"
    );
  }

  if (type === "button") {
    const button = asRecord(message.button);
    return (
      asNonEmptyString(button?.text) ??
      asNonEmptyString(button?.payload) ??
      "[button reply]"
    );
  }

  const mediaObj = asRecord(message[type]);
  const caption = asNonEmptyString(mediaObj?.caption);
  return caption ? `[${type}] ${caption}` : `[${type} message]`;
}

export function extractInboundWhatsAppEvents(
  payload: unknown,
): InboundWhatsAppEvent[] {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.entry)) {
    return [];
  }

  const events: InboundWhatsAppEvent[] = [];

  for (const entryItem of root.entry) {
    const entry = asRecord(entryItem);
    if (!entry || !Array.isArray(entry.changes)) continue;

    for (const changeItem of entry.changes) {
      const change = asRecord(changeItem);
      const value = asRecord(change?.value);
      if (!value) continue;

      const contactNames = new Map<string, string>();
      if (Array.isArray(value.contacts)) {
        for (const contactItem of value.contacts) {
          const contact = asRecord(contactItem);
          const waIdRaw = asNonEmptyString(contact?.wa_id);
          const profile = asRecord(contact?.profile);
          const name = asNonEmptyString(profile?.name);
          const waId = waIdRaw ? normalizeWaPhone(waIdRaw) : null;
          if (waId && name) {
            contactNames.set(waId, name);
          }
        }
      }

      if (!Array.isArray(value.messages)) continue;

      for (const msgItem of value.messages) {
        const message = asRecord(msgItem);
        if (!message) continue;

        const waMessageId = asNonEmptyString(message.id);
        const fromRaw = asNonEmptyString(message.from);
        const waPhone = fromRaw ? normalizeWaPhone(fromRaw) : null;
        if (!waMessageId || !waPhone) continue;

        const referral = asRecord(message.referral);
        const ctwaClid = asNonEmptyString(referral?.ctwa_clid);
        const adId = asNonEmptyString(referral?.source_id);
        const headline = asNonEmptyString(referral?.headline);

        const timestampSec = Number(message.timestamp);
        const receivedAt =
          Number.isFinite(timestampSec) && timestampSec > 0
            ? new Date(timestampSec * 1000)
            : new Date();

        events.push({
          waMessageId,
          waPhone,
          customerName: contactNames.get(waPhone) ?? null,
          body: extractMessageText(message),
          ctwaClid,
          adId,
          headline,
          receivedAt,
        });
      }
    }
  }

  return events;
}
