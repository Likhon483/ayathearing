import { NextRequest } from "next/server";
import { z } from "zod";
import {
  AUTO_SEND_TRIGGER_VALUES,
  MEDIA_TYPE_VALUES,
  type AutoSendTrigger,
  type MediaType,
} from "@/db/schema";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { getWhatsAppConfig } from "@/lib/env";
import { uploadMediaToWhatsAppCloud } from "@/lib/whatsapp/client";
import {
  createWhatsAppMedia,
  deleteWhatsAppMedia,
  getWhatsAppMediaById,
  isValidHttpsUrl,
  listWhatsAppMedia,
  updateWhatsAppMedia,
  validateMediaUploadFile,
} from "@/lib/whatsapp/media";

export const dynamic = "force-dynamic";

const triggerSchema = z.enum(AUTO_SEND_TRIGGER_VALUES);
const mediaTypeSchema = z.enum(MEDIA_TYPE_VALUES);

const jsonCreateSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(120),
  media_type: mediaTypeSchema,
  source_url: z.string().trim().min(1, "HTTPS URL is required.").max(500),
  caption: z.string().trim().max(500).optional().nullable(),
  auto_send_trigger: triggerSchema.optional().default("none"),
  sort_order: z.coerce.number().int().min(0).max(9999).optional().default(0),
});

const patchSchema = z.object({
  id: z.coerce.number().int().positive(),
  title: z.string().trim().min(1).max(120).optional(),
  caption: z.string().trim().max(500).nullable().optional(),
  source_url: z.string().trim().max(500).nullable().optional(),
  auto_send_trigger: triggerSchema.optional(),
  sort_order: z.coerce.number().int().min(0).max(9999).optional(),
});

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  try {
    const items = await listWhatsAppMedia();
    return jsonWithCors(request, { items }, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/whatsapp/media] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load WhatsApp media vault." },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  const contentType = request.headers.get("content-type") ?? "";

  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const fileEntry = formData.get("file");
      const reuploadIdRaw = formData.get("reupload_id");
      const titleRaw =
        typeof formData.get("title") === "string"
          ? (formData.get("title") as string).trim()
          : "";
      const captionRaw =
        typeof formData.get("caption") === "string"
          ? (formData.get("caption") as string).trim()
          : null;
      const sourceUrlRaw =
        typeof formData.get("source_url") === "string"
          ? (formData.get("source_url") as string).trim()
          : "";
      const triggerRaw =
        typeof formData.get("auto_send_trigger") === "string"
          ? (formData.get("auto_send_trigger") as string).trim()
          : "none";
      const mediaTypeRaw =
        typeof formData.get("media_type") === "string"
          ? (formData.get("media_type") as string).trim()
          : "image";
      const sortOrderRaw =
        typeof formData.get("sort_order") === "string"
          ? Number(formData.get("sort_order"))
          : 0;

      const parsedTrigger = triggerSchema.safeParse(triggerRaw);
      if (!parsedTrigger.success) {
        return jsonWithCors(
          request,
          { error: "Invalid auto_send_trigger value." },
          { status: 400 },
        );
      }

      // Case A: Re-uploading an existing item to refresh its 30-day Meta media ID
      if (typeof reuploadIdRaw === "string" && reuploadIdRaw.trim()) {
        const reuploadId = Number(reuploadIdRaw);
        if (!Number.isInteger(reuploadId) || reuploadId <= 0) {
          return jsonWithCors(
            request,
            { error: "Invalid reupload_id." },
            { status: 400 },
          );
        }

        const existing = await getWhatsAppMediaById(reuploadId);
        if (!existing) {
          return jsonWithCors(
            request,
            { error: "Media item not found." },
            { status: 404 },
          );
        }

        if (!(fileEntry instanceof File)) {
          return jsonWithCors(
            request,
            { error: "Please choose a file to refresh Meta Media ID." },
            { status: 400 },
          );
        }

        const validation = validateMediaUploadFile(
          fileEntry.type,
          fileEntry.size,
        );
        if (!validation.ok) {
          return jsonWithCors(
            request,
            { error: validation.error },
            { status: 400 },
          );
        }

        const { phoneNumberId, accessToken } = getWhatsAppConfig();
        const arrayBuf = await fileEntry.arrayBuffer();
        const uploadRes = await uploadMediaToWhatsAppCloud({
          buffer: arrayBuf,
          mimeType: validation.normalizedMime,
          fileName: fileEntry.name || "media",
          phoneNumberId,
          accessToken,
        });

        if (!uploadRes.ok) {
          return jsonWithCors(
            request,
            { error: uploadRes.error },
            { status: uploadRes.statusCode },
          );
        }

        const updated = await updateWhatsAppMedia(reuploadId, {
          metaMediaId: uploadRes.mediaId,
          metaMediaUploadedAt: new Date(),
          mimeType: validation.normalizedMime,
          mediaType: validation.mediaType,
        });

        return jsonWithCors(request, { ok: true, item: updated }, { status: 200 });
      }

      // Case B: New upload or external HTTPS URL via FormData
      if (!titleRaw || titleRaw.length > 120) {
        return jsonWithCors(
          request,
          { error: "Title is required (max 120 characters)." },
          { status: 400 },
        );
      }

      if (fileEntry instanceof File && fileEntry.size > 0) {
        const validation = validateMediaUploadFile(
          fileEntry.type,
          fileEntry.size,
        );
        if (!validation.ok) {
          return jsonWithCors(
            request,
            { error: validation.error },
            { status: 400 },
          );
        }

        const { phoneNumberId, accessToken } = getWhatsAppConfig();
        const arrayBuf = await fileEntry.arrayBuffer();
        const uploadRes = await uploadMediaToWhatsAppCloud({
          buffer: arrayBuf,
          mimeType: validation.normalizedMime,
          fileName: fileEntry.name || "ayat-media",
          phoneNumberId,
          accessToken,
        });

        if (!uploadRes.ok) {
          return jsonWithCors(
            request,
            { error: uploadRes.error },
            { status: uploadRes.statusCode },
          );
        }

        const created = await createWhatsAppMedia({
          title: titleRaw,
          mediaType: validation.mediaType,
          mimeType: validation.normalizedMime,
          caption: captionRaw,
          sourceUrl: sourceUrlRaw && isValidHttpsUrl(sourceUrlRaw) ? sourceUrlRaw : null,
          metaMediaId: uploadRes.mediaId,
          metaMediaUploadedAt: new Date(),
          autoSendTrigger: parsedTrigger.data,
          sortOrder: Number.isFinite(sortOrderRaw) ? sortOrderRaw : 0,
        });

        return jsonWithCors(request, { ok: true, item: created }, { status: 201 });
      }

      // External HTTPS URL without file
      if (!sourceUrlRaw || !isValidHttpsUrl(sourceUrlRaw)) {
        return jsonWithCors(
          request,
          {
            error:
              "Select a JPG/PNG/WebP/MP4 file to upload directly to Meta, or provide a valid https:// URL.",
          },
          { status: 400 },
        );
      }

      const parsedType = mediaTypeSchema.safeParse(mediaTypeRaw);
      const mediaType: MediaType = parsedType.success
        ? parsedType.data
        : "image";

      const created = await createWhatsAppMedia({
        title: titleRaw,
        mediaType,
        mimeType: mediaType === "video" ? "video/mp4" : "image/jpeg",
        caption: captionRaw,
        sourceUrl: sourceUrlRaw,
        metaMediaId: null,
        metaMediaUploadedAt: null,
        autoSendTrigger: parsedTrigger.data,
        sortOrder: Number.isFinite(sortOrderRaw) ? sortOrderRaw : 0,
      });

      return jsonWithCors(request, { ok: true, item: created }, { status: 201 });
    }

    // JSON body fallback for external HTTPS URL registration
    let jsonBody: unknown;
    try {
      jsonBody = await request.json();
    } catch {
      return jsonWithCors(
        request,
        { error: "Expected multipart/form-data or valid JSON body." },
        { status: 400 },
      );
    }

    const parsedJson = jsonCreateSchema.safeParse(jsonBody);
    if (!parsedJson.success) {
      return jsonWithCors(
        request,
        { error: parsedJson.error.issues[0]?.message ?? "Invalid payload." },
        { status: 400 },
      );
    }

    if (!isValidHttpsUrl(parsedJson.data.source_url)) {
      return jsonWithCors(
        request,
        { error: "source_url must start with https://" },
        { status: 400 },
      );
    }

    const created = await createWhatsAppMedia({
      title: parsedJson.data.title,
      mediaType: parsedJson.data.media_type,
      mimeType:
        parsedJson.data.media_type === "video" ? "video/mp4" : "image/jpeg",
      caption: parsedJson.data.caption ?? null,
      sourceUrl: parsedJson.data.source_url,
      metaMediaId: null,
      metaMediaUploadedAt: null,
      autoSendTrigger: parsedJson.data.auto_send_trigger,
      sortOrder: parsedJson.data.sort_order,
    });

    return jsonWithCors(request, { ok: true, item: created }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/admin/whatsapp/media] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to save WhatsApp media item." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid update payload." },
      { status: 400 },
    );
  }

  if (
    parsed.data.source_url &&
    !isValidHttpsUrl(parsed.data.source_url)
  ) {
    return jsonWithCors(
      request,
      { error: "source_url must be a valid https:// URL." },
      { status: 400 },
    );
  }

  try {
    const updated = await updateWhatsAppMedia(parsed.data.id, {
      title: parsed.data.title,
      caption: parsed.data.caption,
      sourceUrl: parsed.data.source_url,
      autoSendTrigger: parsed.data.auto_send_trigger as
        | AutoSendTrigger
        | undefined,
      sortOrder: parsed.data.sort_order,
    });

    if (!updated) {
      return jsonWithCors(
        request,
        { error: "Media item not found." },
        { status: 404 },
      );
    }

    return jsonWithCors(request, { ok: true, item: updated }, { status: 200 });
  } catch (error) {
    console.error("[PATCH /api/admin/whatsapp/media] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to update WhatsApp media item." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  let rawId = request.nextUrl.searchParams.get("id");
  if (!rawId) {
    try {
      const body = (await request.json()) as { id?: unknown };
      if (body?.id !== undefined) rawId = String(body.id);
    } catch {
      rawId = null;
    }
  }

  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonWithCors(
      request,
      { error: "Valid media id is required." },
      { status: 400 },
    );
  }

  try {
    const deleted = await deleteWhatsAppMedia(id);
    if (!deleted) {
      return jsonWithCors(
        request,
        { error: "Media item not found." },
        { status: 404 },
      );
    }
    return jsonWithCors(request, { ok: true, deletedId: id }, { status: 200 });
  } catch (error) {
    console.error("[DELETE /api/admin/whatsapp/media] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to delete WhatsApp media item." },
      { status: 500 },
    );
  }
}
