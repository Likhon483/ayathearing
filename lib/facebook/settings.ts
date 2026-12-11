import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { getFacebookEnvConfig, getWhatsAppConfig } from "@/lib/env";
import {
  ensureWhatsAppSchemaReady,
  isMissingSchemaError,
  withWhatsAppSchemaHealing,
} from "@/lib/whatsapp/schema-guard";

export const FB_SETTING_KEYS = {
  PAGE_ID: "facebook_page_id",
  PAGE_ACCESS_TOKEN: "facebook_page_access_token",
  VERIFY_TOKEN: "facebook_verify_token",
  MESSENGER_AI_ENABLED: "messenger_ai_enabled",
  COMMENT_AUTO_REPLY_ENABLED: "fb_comment_auto_reply_enabled",
} as const;

export interface FacebookRuntimeConfig {
  pageId: string;
  pageAccessToken: string;
  verifyToken: string;
  messengerAiEnabled: boolean;
  fbCommentAutoReplyEnabled: boolean;
}

export interface FacebookPublicSettings {
  pageId: string;
  verifyToken: string;
  hasPageAccessToken: boolean;
  pageAccessTokenMasked: string | null;
  messengerAiEnabled: boolean;
  fbCommentAutoReplyEnabled: boolean;
  facebookConfigured: boolean;
}

function maskSecret(secret: string): string | null {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 10) return "••••••••";
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
}

function resolveEnvDefaults(): FacebookRuntimeConfig {
  const fbEnv = getFacebookEnvConfig();
  const waEnv = getWhatsAppConfig();
  return {
    pageId: fbEnv.pageId,
    pageAccessToken: fbEnv.pageAccessToken,
    verifyToken: fbEnv.verifyToken || waEnv.verifyToken,
    messengerAiEnabled: true,
    fbCommentAutoReplyEnabled: true,
  };
}

export async function getFacebookRuntimeConfig(): Promise<FacebookRuntimeConfig> {
  const defaults = resolveEnvDefaults();

  try {
    const rows = await withWhatsAppSchemaHealing(() =>
      db
        .select({
          key: appSettings.setting_key,
          value: appSettings.setting_value,
        })
        .from(appSettings)
        .where(
          inArray(appSettings.setting_key, Object.values(FB_SETTING_KEYS)),
        ),
    );

    const map = new Map(rows.map((r) => [r.key, r.value]));

    const pageId =
      map.get(FB_SETTING_KEYS.PAGE_ID)?.trim() || defaults.pageId;
    const pageAccessToken =
      map.get(FB_SETTING_KEYS.PAGE_ACCESS_TOKEN)?.trim() ||
      defaults.pageAccessToken;
    const verifyToken =
      map.get(FB_SETTING_KEYS.VERIFY_TOKEN)?.trim() || defaults.verifyToken;

    const messengerRaw = map.get(FB_SETTING_KEYS.MESSENGER_AI_ENABLED);
    const commentRaw = map.get(FB_SETTING_KEYS.COMMENT_AUTO_REPLY_ENABLED);

    return {
      pageId,
      pageAccessToken,
      verifyToken,
      messengerAiEnabled:
        messengerRaw !== undefined ? messengerRaw === "true" : true,
      fbCommentAutoReplyEnabled:
        commentRaw !== undefined ? commentRaw === "true" : true,
    };
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.error("[facebook-settings] Failed to read runtime config:", error);
    }
    return defaults;
  }
}

export async function getFacebookPublicSettings(): Promise<FacebookPublicSettings> {
  const cfg = await getFacebookRuntimeConfig();
  return {
    pageId: cfg.pageId,
    verifyToken: cfg.verifyToken,
    hasPageAccessToken: cfg.pageAccessToken.length > 0,
    pageAccessTokenMasked: maskSecret(cfg.pageAccessToken),
    messengerAiEnabled: cfg.messengerAiEnabled,
    fbCommentAutoReplyEnabled: cfg.fbCommentAutoReplyEnabled,
    facebookConfigured:
      cfg.pageId.length > 0 && cfg.pageAccessToken.length > 0,
  };
}

export interface SaveFacebookSettingsInput {
  pageId?: string;
  pageAccessToken?: string;
  clearPageAccessToken?: boolean;
  verifyToken?: string;
  messengerAiEnabled?: boolean;
  fbCommentAutoReplyEnabled?: boolean;
}

export async function saveFacebookSettings(
  input: SaveFacebookSettingsInput,
): Promise<FacebookPublicSettings> {
  const entries: Array<[string, string]> = [];

  if (typeof input.pageId === "string") {
    entries.push([FB_SETTING_KEYS.PAGE_ID, input.pageId.trim().slice(0, 128)]);
  }
  if (input.clearPageAccessToken) {
    entries.push([FB_SETTING_KEYS.PAGE_ACCESS_TOKEN, ""]);
  } else if (
    typeof input.pageAccessToken === "string" &&
    input.pageAccessToken.trim().length > 0
  ) {
    entries.push([
      FB_SETTING_KEYS.PAGE_ACCESS_TOKEN,
      input.pageAccessToken.trim().slice(0, 490),
    ]);
  }
  if (typeof input.verifyToken === "string") {
    entries.push([
      FB_SETTING_KEYS.VERIFY_TOKEN,
      input.verifyToken.trim().slice(0, 200),
    ]);
  }
  if (typeof input.messengerAiEnabled === "boolean") {
    entries.push([
      FB_SETTING_KEYS.MESSENGER_AI_ENABLED,
      input.messengerAiEnabled ? "true" : "false",
    ]);
  }
  if (typeof input.fbCommentAutoReplyEnabled === "boolean") {
    entries.push([
      FB_SETTING_KEYS.COMMENT_AUTO_REPLY_ENABLED,
      input.fbCommentAutoReplyEnabled ? "true" : "false",
    ]);
  }

  const upsertAll = async () => {
    for (const [setting_key, setting_value] of entries) {
      await db
        .insert(appSettings)
        .values({ setting_key, setting_value })
        .onDuplicateKeyUpdate({ set: { setting_value } });
    }
  };

  if (entries.length > 0) {
    try {
      await upsertAll();
    } catch (error) {
      if (!isMissingSchemaError(error)) {
        throw error;
      }
      await ensureWhatsAppSchemaReady();
      await upsertAll();
    }
  }

  return getFacebookPublicSettings();
}

export async function testFacebookPageConnection(params: {
  pageAccessToken?: string;
  fetchFn?: typeof fetch;
}): Promise<
  | { ok: true; pageId: string; pageName: string }
  | { ok: false; error: string }
> {
  const cfg = await getFacebookRuntimeConfig();
  const token = (params.pageAccessToken ?? cfg.pageAccessToken).trim();

  if (!token) {
    return {
      ok: false,
      error: "Facebook Page Access Token is not configured.",
    };
  }

  const impl = params.fetchFn ?? fetch;
  const url = `https://graph.facebook.com/v21.0/me?fields=id,name&access_token=${encodeURIComponent(token)}`;

  try {
    const res = await impl(url, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await res.text();
    let parsed: {
      id?: string;
      name?: string;
      error?: { message?: string };
    } | null = null;
    try {
      parsed = JSON.parse(rawText) as {
        id?: string;
        name?: string;
        error?: { message?: string };
      };
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed?.id) {
      return {
        ok: false,
        error:
          parsed?.error?.message ||
          `Graph API returned HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      pageId: parsed.id,
      pageName: parsed.name || parsed.id,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Network error reaching Facebook Graph API.",
    };
  }
}
