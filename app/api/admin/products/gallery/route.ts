import { NextRequest } from "next/server";
import { z } from "zod";
import { AUTO_SEND_TRIGGER_VALUES } from "@/db/schema";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { getStoreUrl } from "@/lib/env";
import {
  getProductGalleryImages,
  saveProductGalleryImages,
} from "@/lib/products";
import { createWhatsAppMedia, isValidHttpsUrl } from "@/lib/whatsapp/media";

export const dynamic = "force-dynamic";

const galleryUpdateSchema = z.object({
  slug: z.string().trim().min(1).max(120),
  images: z.array(z.string().trim().min(1).max(400)).max(12),
});

const syncMediaSchema = z.object({
  title: z.string().trim().min(1).max(120),
  imageUrl: z.string().trim().min(1).max(400),
  caption: z.string().trim().max(500).optional().nullable(),
  autoSendTrigger: z.enum(AUTO_SEND_TRIGGER_VALUES).optional().default("photo"),
});

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  const slug = request.nextUrl.searchParams.get("slug")?.trim() || "";
  if (!slug) {
    return jsonWithCors(request, { error: "slug is required." }, { status: 400 });
  }

  const images = await getProductGalleryImages(slug);
  return jsonWithCors(request, { slug, images }, { status: 200 });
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

  const parsed = galleryUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid gallery payload." },
      { status: 400 },
    );
  }

  try {
    const saved = await saveProductGalleryImages(
      parsed.data.slug,
      parsed.data.images,
    );
    return jsonWithCors(
      request,
      { ok: true, slug: parsed.data.slug, images: saved },
      { status: 200 },
    );
  } catch (error) {
    return jsonWithCors(
      request,
      {
        error:
          error instanceof Error ? error.message : "Failed saving gallery.",
      },
      { status: 400 },
    );
  }
}

export async function POST(request: NextRequest) {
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

  const parsed = syncMediaSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid media payload." },
      { status: 400 },
    );
  }

  const storeBase = getStoreUrl().replace(/\/+$/, "");
  let resolvedUrl = parsed.data.imageUrl.trim();
  if (!/^https?:\/\//i.test(resolvedUrl)) {
    const cleanRel = resolvedUrl.replace(/^\/+/, "");
    resolvedUrl = cleanRel.startsWith("images/")
      ? `${storeBase}/${cleanRel}`
      : `${storeBase}/images/${cleanRel}`;
  }

  if (!isValidHttpsUrl(resolvedUrl)) {
    return jsonWithCors(
      request,
      { error: "Media URL must resolve to a valid https:// URL." },
      { status: 400 },
    );
  }

  const lower = resolvedUrl.toLowerCase();
  const mimeType = lower.endsWith(".png")
    ? "image/png"
    : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
      ? "image/jpeg"
      : "image/webp";

  try {
    const item = await createWhatsAppMedia({
      title: parsed.data.title,
      mediaType: "image",
      mimeType,
      caption: parsed.data.caption ?? "AYAT Premium Hearing Aid",
      sourceUrl: resolvedUrl,
      metaMediaId: null,
      metaMediaUploadedAt: null,
      autoSendTrigger: parsed.data.autoSendTrigger,
    });
    return jsonWithCors(request, { ok: true, item }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/admin/products/gallery] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed adding product image to Media Vault." },
      { status: 500 },
    );
  }
}
