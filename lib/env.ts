export function stripWrappingQuotes(value: string | undefined): string {
  if (!value) return "";
  let trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

const DEFAULT_ALLOWED_ORIGINS = [
  "https://ayathearingcare.com",
  "https://www.ayathearingcare.com",
  "https://app.ayathearingcare.com",
];

export function getAllowedOrigins(): string[] {
  const raw = stripWrappingQuotes(process.env.ALLOWED_ORIGINS);
  if (!raw) {
    return DEFAULT_ALLOWED_ORIGINS;
  }
  const parsed = raw
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_ORIGINS;
}

export function getAuthSecret(): Uint8Array {
  const secret = stripWrappingQuotes(process.env.AUTH_SECRET);
  if (!secret || secret.length < 16) {
    throw new Error(
      "AUTH_SECRET environment variable is missing or too short (minimum 16 characters).",
    );
  }
  return new TextEncoder().encode(secret);
}

export function getCronSecret(): string {
  return stripWrappingQuotes(process.env.CRON_SECRET);
}

export function getMetaConfig() {
  return {
    pixelId: stripWrappingQuotes(process.env.META_PIXEL_ID),
    accessToken: stripWrappingQuotes(process.env.META_CAPI_ACCESS_TOKEN),
    testEventCode: stripWrappingQuotes(process.env.META_TEST_EVENT_CODE),
  };
}

export function getAppUrl(): string {
  return (
    stripWrappingQuotes(process.env.NEXT_PUBLIC_APP_URL).replace(/\/+$/, "") ||
    "https://app.ayathearingcare.com"
  );
}

export function getStoreUrl(): string {
  return (
    stripWrappingQuotes(process.env.NEXT_PUBLIC_STORE_URL).replace(/\/+$/, "") ||
    "https://ayathearingcare.com"
  );
}

export function getWhatsAppConfig() {
  return {
    metaAppSecret: stripWrappingQuotes(process.env.META_APP_SECRET),
    verifyToken: stripWrappingQuotes(process.env.WHATSAPP_VERIFY_TOKEN),
    accessToken: stripWrappingQuotes(process.env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberId: stripWrappingQuotes(process.env.WHATSAPP_PHONE_NUMBER_ID),
  };
}

export function getGeminiApiKey(): string {
  return stripWrappingQuotes(process.env.GEMINI_API_KEY);
}

export function getFacebookEnvConfig() {
  return {
    pageId: stripWrappingQuotes(process.env.FACEBOOK_PAGE_ID),
    pageAccessToken: stripWrappingQuotes(process.env.FACEBOOK_PAGE_ACCESS_TOKEN),
    verifyToken: stripWrappingQuotes(process.env.FACEBOOK_VERIFY_TOKEN),
  };
}
