import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { getGeminiApiKey, getWhatsAppConfig } from "@/lib/env";
import {
  ensureWhatsAppSchemaReady,
  isMissingSchemaError,
  withWhatsAppSchemaHealing,
} from "./schema-guard";

export const WHATSAPP_AI_AUTO_REPLY_SETTING_KEY = "whatsapp_ai_auto_reply";
export const WHATSAPP_AI_DIAGNOSTIC_SETTING_KEY = "whatsapp_ai_last_status";

export interface AiAutoReplySettings {
  enabled: boolean;
  hasGeminiKey: boolean;
  geminiConfigured: boolean;
  whatsappSendConfigured: boolean;
  lastStatus: string | null;
  lastDiagnostic: string | null;
  lastDiagnosticAt: string | null;
}

const globalForWaDiag = globalThis as unknown as {
  ayatWaAiLastStatus?: { status: string; updatedAt: string };
};

function getRuntimeStatusSummary() {
  const geminiConfigured = getGeminiApiKey().trim().length > 0;
  const wa = getWhatsAppConfig();
  const whatsappSendConfigured =
    wa.phoneNumberId.trim().length > 0 && wa.accessToken.trim().length > 0;
  return { geminiConfigured, whatsappSendConfigured };
}

export async function recordAiDiagnosticStatus(status: string): Promise<void> {
  const cleanStatus = status.trim().slice(0, 480);
  const nowIso = new Date().toISOString();
  globalForWaDiag.ayatWaAiLastStatus = {
    status: cleanStatus,
    updatedAt: nowIso,
  };

  const upsertDiag = async () => {
    await db
      .insert(appSettings)
      .values({
        setting_key: WHATSAPP_AI_DIAGNOSTIC_SETTING_KEY,
        setting_value: cleanStatus,
      })
      .onDuplicateKeyUpdate({
        set: {
          setting_value: cleanStatus,
        },
      });
  };

  try {
    await upsertDiag();
  } catch (error) {
    if (isMissingSchemaError(error)) {
      try {
        await ensureWhatsAppSchemaReady();
        await upsertDiag();
      } catch {
        // Ignore if DB user lacks DDL permission; memory cache still holds latest diagnostic.
      }
    }
  }
}

export async function isAiAutoReplyEnabled(): Promise<boolean> {
  const { geminiConfigured } = getRuntimeStatusSummary();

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
      return geminiConfigured;
    }
    return row.value === "true";
  } catch (error) {
    console.error("[whatsapp-settings] Error loading AI auto-reply flag:", error);
    return geminiConfigured;
  }
}

export async function getAiAutoReplySettings(): Promise<AiAutoReplySettings> {
  const { geminiConfigured, whatsappSendConfigured } = getRuntimeStatusSummary();
  const memDiag = globalForWaDiag.ayatWaAiLastStatus;

  try {
    const rows = await withWhatsAppSchemaHealing(() =>
      db
        .select({
          key: appSettings.setting_key,
          value: appSettings.setting_value,
          updatedAt: appSettings.updated_at,
        })
        .from(appSettings)
        .where(
          inArray(appSettings.setting_key, [
            WHATSAPP_AI_AUTO_REPLY_SETTING_KEY,
            WHATSAPP_AI_DIAGNOSTIC_SETTING_KEY,
          ]),
        ),
    );

    const enabledRow = rows.find(
      (r) => r.key === WHATSAPP_AI_AUTO_REPLY_SETTING_KEY,
    );
    const diagRow = rows.find(
      (r) => r.key === WHATSAPP_AI_DIAGNOSTIC_SETTING_KEY,
    );

    let lastDiagnostic = memDiag?.status ?? null;
    let lastDiagnosticAt = memDiag?.updatedAt ?? null;

    if (diagRow?.value) {
      try {
        const parsed = JSON.parse(diagRow.value) as {
          status?: string;
          at?: string;
        };
        if (parsed.status) {
          lastDiagnostic = parsed.status;
          lastDiagnosticAt =
            parsed.at ?? diagRow.updatedAt.toISOString();
        }
      } catch {
        lastDiagnostic = diagRow.value;
        lastDiagnosticAt = diagRow.updatedAt.toISOString();
      }
    }

    return {
      enabled: enabledRow ? enabledRow.value === "true" : geminiConfigured,
      hasGeminiKey: geminiConfigured,
      geminiConfigured,
      whatsappSendConfigured,
      lastStatus: lastDiagnostic,
      lastDiagnostic,
      lastDiagnosticAt,
    };
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.error("[whatsapp-settings] Error loading AI auto-reply setting:", error);
    }
    return {
      enabled: geminiConfigured,
      hasGeminiKey: geminiConfigured,
      geminiConfigured,
      whatsappSendConfigured,
      lastStatus: memDiag?.status ?? null,
      lastDiagnostic: memDiag?.status ?? null,
      lastDiagnosticAt: memDiag?.updatedAt ?? null,
    };
  }
}

export async function setAiAutoReplyEnabled(
  enabled: boolean,
): Promise<AiAutoReplySettings> {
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

  return getAiAutoReplySettings();
}
