import { sanitizeAiBrandOutput } from "@/lib/whatsapp/ai-reply";
import type { AutoSendTrigger, MediaType } from "@/db/schema";

export const ALLOWED_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_VIDEO_MIMES = ["video/mp4"] as const;

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_BYTES = 16 * 1024 * 1024; // 16 MB
export const META_MEDIA_STALE_DAYS = 25;

export type MediaIntent = "none" | "photo" | "video" | "both";

const PHOTO_PATTERNS: RegExp[] = [
  /ছবি/,
  /পিকচার/,
  /পিক/,
  /ফটো/,
  /দেখতে\s*কেমন/,
  /কেমন\s*দেখতে/,
  /\bphoto(s)?\b/i,
  /\bpic(s)?\b/i,
  /\bpicture(s)?\b/i,
  /\bimage(s)?\b/i,
];

const VIDEO_PATTERNS: RegExp[] = [
  /ভিডিও/,
  /ভীডিও/,
  /ডেমো/,
  /চালিয়ে\s*দেখান/,
  /চালিয়ে\s*দেখান/,
  /ব্যবহার\s*করে\s*দেখান/,
  /\bvideo(s)?\b/i,
  /\bdemo\b/i,
];

/**
 * Detects whether an inbound customer message asks for product photos, demo videos, or both.
 */
export function detectMediaAutoSendIntent(text: string): MediaIntent {
  const clean = text.trim();
  if (!clean) return "none";

  const wantsPhoto = PHOTO_PATTERNS.some((re) => re.test(clean));
  const wantsVideo = VIDEO_PATTERNS.some((re) => re.test(clean));

  if (wantsPhoto && wantsVideo) return "both";
  if (wantsPhoto) return "photo";
  if (wantsVideo) return "video";
  return "none";
}

export function doesTriggerMatchIntent(
  trigger: AutoSendTrigger | string,
  intent: MediaIntent,
): boolean {
  if (intent === "none" || trigger === "none") return false;
  if (trigger === "both") return true;
  if (intent === "both") return trigger === "photo" || trigger === "video";
  return trigger === intent;
}

export function validateMediaUploadFile(
  mimeType: string,
  sizeBytes: number,
):
  | { ok: true; mediaType: MediaType; normalizedMime: string }
  | { ok: false; error: string } {
  const normalizedMime = mimeType.trim().toLowerCase();

  if (
    (ALLOWED_IMAGE_MIMES as readonly string[]).includes(normalizedMime)
  ) {
    if (sizeBytes <= 0 || sizeBytes > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        error: "Image size must be greater than 0 and at most 5 MB.",
      };
    }
    return { ok: true, mediaType: "image", normalizedMime };
  }

  if (
    (ALLOWED_VIDEO_MIMES as readonly string[]).includes(normalizedMime)
  ) {
    if (sizeBytes <= 0 || sizeBytes > MAX_VIDEO_BYTES) {
      return {
        ok: false,
        error: "Video (MP4) size must be greater than 0 and at most 16 MB.",
      };
    }
    return { ok: true, mediaType: "video", normalizedMime };
  }

  return {
    ok: false,
    error: "Unsupported file format. Upload JPG, PNG, WebP (<=5MB) or MP4 (<=16MB).",
  };
}

export function isValidHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

export function isMetaMediaStale(
  uploadedAt: Date | string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!uploadedAt) return false;
  const ts =
    uploadedAt instanceof Date
      ? uploadedAt.getTime()
      : new Date(uploadedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  const ageDays = (nowMs - ts) / (1000 * 60 * 60 * 24);
  return ageDays >= META_MEDIA_STALE_DAYS;
}

export function buildMediaOutboundMessageBody(
  mediaType: MediaType,
  title: string,
  caption?: string | null,
): string {
  const tag = mediaType === "video" ? "[MEDIA:VIDEO]" : "[MEDIA:IMAGE]";
  const cleanCaption = caption?.trim();
  return cleanCaption ? `${tag} ${title} — ${cleanCaption}` : `${tag} ${title}`;
}

export function sanitizeMediaCaption(
  caption: string | null | undefined,
): string | null {
  const trimmed = caption?.trim();
  if (!trimmed) return null;
  const sanitized = sanitizeAiBrandOutput(trimmed);
  return sanitized.slice(0, 500) || null;
}

export function buildMediaFollowUpBanglaReply(
  sentTypes: Array<MediaType>,
): string {
  const hasPhoto = sentTypes.includes("image");
  const hasVideo = sentTypes.includes("video");

  let raw = "";
  if (hasPhoto && hasVideo) {
    raw =
      "AYAT Premium Hearing Aid-এর আসল ছবি ও ডেমো ভিডিও উপরে পাঠানো হয়েছে। দেখে নিন, অর্ডার করতে চাইলে আপনার নাম, মোবাইল নাম্বার ও সম্পূর্ণ ঠিকানা দিন।";
  } else if (hasVideo) {
    raw =
      "AYAT Premium Hearing Aid-এর ডেমো ভিডিও উপরে পাঠানো হয়েছে। ভিডিওটি দেখে নিন, অর্ডার করতে চাইলে আপনার নাম, মোবাইল নাম্বার ও সম্পূর্ণ ঠিকানা দিন।";
  } else {
    raw =
      "AYAT Premium Hearing Aid-এর আসল ছবি উপরে পাঠানো হয়েছে। ছবিটি দেখে নিন, অর্ডার করতে চাইলে আপনার নাম, মোবাইল নাম্বার ও সম্পূর্ণ ঠিকানা দিন।";
  }

  return sanitizeAiBrandOutput(raw);
}
