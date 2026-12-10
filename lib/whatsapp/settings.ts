import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { getGeminiApiKey } from "@/lib/env";
import {
  ensureWhatsAppSchemaReady,
  isMissingSchemaError,
  withWhatsAppSchemaHealing,
} from "./schema-guard";

export const WHATSAPP_AI_AUTO_REPLY_SETTING_KEY = "whatsapp_ai_auto_reply";

export interface AiAutoReplySettings {
  enabled: boolean;
  geminiConfigured: boolean;
}

export async function getAiAutoReplySettings(): Promise<AiAutoReplySettings> {
  const geminiConfigured = getGeminiApiKey().length > 0;

  try {
    const rows = await withWhatsAppSchemaHealing(() =>
      db
        .select({ value: appSettings.setting_value })
        .from(appSettings)
        .where(eq(appSettings.setting_key, WHATSAPP_AI_AUTO_REPLY_SETTING_KEY))
        .limit(1),
    );

    const row = rows[0];
    if (!row) {
      return {
        enabled: geminiConfigured,
        geminiConfigured,
      };
    }

    return {
      enabled: row.value === "true",
      geminiConfigured,
    };
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return {
        enabled: geminiConfigured,
        geminiConfigured,
      };
    }
    console.error("[whatsapp-settings] Error loading AI auto-reply setting:", error);
    return {
      enabled: geminiConfigured,
      geminiConfigured,
    };
  }
}

export async function setAiAutoReplyEnabled(
  enabled: boolean,
): Promise<AiAutoReplySettings> {
  const geminiConfigured = getGeminiApiKey().length > 0;
  const serialized = enabled ? "true" : "false";

  const upsertSetting = async () => {
    await db
      .insert(appSettings)
      .values({
        setting_key: WHATSAPP_AI_AUTO_REPLY_SETTING_KEY,
        setting_value: serialized,
      })
      .onDuplicateKeyUpdate({
        set: {
          setting_value: serialized,
        },
      });
  };

  try {
    await upsertSetting();
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      throw error;
    }

    await ensureWhatsAppSchemaReady();
    await upsertSetting();
  }

  return {
    enabled,
    geminiConfigured,
  };
}
