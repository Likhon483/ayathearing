import { asc, desc, eq } from "drizzle-orm";

import { db } from "@/db";
import {
  whatsappMediaLibrary,
  type AutoSendTrigger,
  type MediaType,
  type WhatsappMediaRow,
} from "@/db/schema";
import { withWhatsAppSchemaHealing } from "@/lib/whatsapp/schema-guard";
import {
  buildMediaFollowUpBanglaReply,
  buildMediaOutboundMessageBody,
  detectMediaAutoSendIntent,
  doesTriggerMatchIntent,
  isMetaMediaStale,
  isValidHttpsUrl,
  sanitizeMediaCaption,
  validateMediaUploadFile,
  type MediaIntent,
} from "@/lib/whatsapp/media-utils";

export {
  buildMediaFollowUpBanglaReply,
  buildMediaOutboundMessageBody,
  detectMediaAutoSendIntent,
  doesTriggerMatchIntent,
  isMetaMediaStale,
  isValidHttpsUrl,
  sanitizeMediaCaption,
  validateMediaUploadFile,
  type MediaIntent,
};

export interface CreateWhatsAppMediaInput {
  title: string;
  mediaType: MediaType;
  mimeType: string;
  caption?: string | null;
  sourceUrl?: string | null;
  metaMediaId?: string | null;
  metaMediaUploadedAt?: Date | null;
  autoSendTrigger?: AutoSendTrigger;
  sortOrder?: number;
}

export interface UpdateWhatsAppMediaInput {
  title?: string;
  caption?: string | null;
  sourceUrl?: string | null;
  autoSendTrigger?: AutoSendTrigger;
  sortOrder?: number;
  metaMediaId?: string | null;
  metaMediaUploadedAt?: Date | null;
  mimeType?: string;
  mediaType?: MediaType;
}

export async function listWhatsAppMedia(): Promise<WhatsappMediaRow[]> {
  return withWhatsAppSchemaHealing(async () => {
    return db
      .select()
      .from(whatsappMediaLibrary)
      .orderBy(
        asc(whatsappMediaLibrary.sort_order),
        desc(whatsappMediaLibrary.id),
      );
  });
}

export async function getWhatsAppMediaById(
  id: number,
): Promise<WhatsappMediaRow | null> {
  return withWhatsAppSchemaHealing(async () => {
    const [row] = await db
      .select()
      .from(whatsappMediaLibrary)
      .where(eq(whatsappMediaLibrary.id, id))
      .limit(1);
    return row ?? null;
  });
}

export async function listAutoSendMediaForIntent(
  intent: MediaIntent,
): Promise<WhatsappMediaRow[]> {
  if (intent === "none") return [];
  const rows = await listWhatsAppMedia();
  return rows.filter((row) =>
    doesTriggerMatchIntent(row.auto_send_trigger, intent),
  );
}

export async function createWhatsAppMedia(
  input: CreateWhatsAppMediaInput,
): Promise<WhatsappMediaRow> {
  return withWhatsAppSchemaHealing(async () => {
    const cleanCaption = sanitizeMediaCaption(input.caption);
    const result = await db.insert(whatsappMediaLibrary).values({
      title: input.title.trim().slice(0, 120),
      media_type: input.mediaType,
      source_url: input.sourceUrl?.trim() || null,
      mime_type: input.mimeType.trim().slice(0, 64),
      caption: cleanCaption,
      meta_media_id: input.metaMediaId?.trim() || null,
      meta_media_uploaded_at: input.metaMediaUploadedAt ?? null,
      auto_send_trigger: input.autoSendTrigger ?? "none",
      sort_order: input.sortOrder ?? 0,
    });

    const insertId = Number(result[0].insertId);
    const [created] = await db
      .select()
      .from(whatsappMediaLibrary)
      .where(eq(whatsappMediaLibrary.id, insertId))
      .limit(1);

    if (!created) {
      throw new Error("Failed to read back created WhatsApp media item.");
    }
    return created;
  });
}

export async function updateWhatsAppMedia(
  id: number,
  patch: UpdateWhatsAppMediaInput,
): Promise<WhatsappMediaRow | null> {
  return withWhatsAppSchemaHealing(async () => {
    const updatePayload: Partial<typeof whatsappMediaLibrary.$inferInsert> = {};

    if (patch.title !== undefined) {
      updatePayload.title = patch.title.trim().slice(0, 120);
    }
    if (patch.caption !== undefined) {
      updatePayload.caption = sanitizeMediaCaption(patch.caption);
    }
    if (patch.sourceUrl !== undefined) {
      updatePayload.source_url = patch.sourceUrl?.trim() || null;
    }
    if (patch.autoSendTrigger !== undefined) {
      updatePayload.auto_send_trigger = patch.autoSendTrigger;
    }
    if (patch.sortOrder !== undefined) {
      updatePayload.sort_order = patch.sortOrder;
    }
    if (patch.metaMediaId !== undefined) {
      updatePayload.meta_media_id = patch.metaMediaId?.trim() || null;
    }
    if (patch.metaMediaUploadedAt !== undefined) {
      updatePayload.meta_media_uploaded_at = patch.metaMediaUploadedAt;
    }
    if (patch.mimeType !== undefined) {
      updatePayload.mime_type = patch.mimeType.trim().slice(0, 64);
    }
    if (patch.mediaType !== undefined) {
      updatePayload.media_type = patch.mediaType;
    }

    if (Object.keys(updatePayload).length > 0) {
      await db
        .update(whatsappMediaLibrary)
        .set(updatePayload)
        .where(eq(whatsappMediaLibrary.id, id));
    }

    const [updated] = await db
      .select()
      .from(whatsappMediaLibrary)
      .where(eq(whatsappMediaLibrary.id, id))
      .limit(1);

    return updated ?? null;
  });
}

export async function deleteWhatsAppMedia(id: number): Promise<boolean> {
  return withWhatsAppSchemaHealing(async () => {
    const existing = await getWhatsAppMediaById(id);
    if (!existing) return false;
    await db
      .delete(whatsappMediaLibrary)
      .where(eq(whatsappMediaLibrary.id, id));
    return true;
  });
}
