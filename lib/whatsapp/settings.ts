import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { getGeminiApiKey } from "@/lib/env";

export const WHATSAPP_AI_AUTO_REPLY_SETTING_KEY = "whatsapp_ai_auto_reply";

export interface AiAutoReplySettings {
  enabled: boolean;
  geminiConfigured: boolean;
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as {
    code?: unknown;
    errno?: unknown;
    cause?: { code?: unknown; errno?: unknown };
  };
  return (
    record.code === "ER_NO_SUCH_TABLE" ||
    record.errno === 1146 ||
    record.cause?.code === "ER_NO_SUCH_TABLE" ||
    record.cause?.errno === 1146
  );
}

export async function getAiAutoReplySettings(): Promise<AiAutoReplySettings> {
  const geminiConfigured = getGeminiApiKey().length > 0;

  try {
    const rows = await db
      .select({ value: appSettings.setting_value })
      .from(appSettings)
      .where(eq(appSettings.setting_key, WHATSAPP_AI_AUTO_REPLY_SETTING_KEY))
      .limit(1);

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
    if (isMissingTableError(error)) {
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
    if (!isMissingTableError(error)) {
      throw error;
    }

    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`setting_key\` varchar(100) NOT NULL,
        \`setting_value\` varchar(500) NOT NULL,
        \`updated_at\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT \`app_settings_setting_key\` PRIMARY KEY(\`setting_key\`)
      )
    `);
    await upsertSetting();
  }

  return {
    enabled,
    geminiConfigured,
  };
}
