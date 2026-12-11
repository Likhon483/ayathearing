import { NextRequest } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import {
  getFacebookPublicSettings,
  saveFacebookSettings,
} from "@/lib/facebook/settings";

export const dynamic = "force-dynamic";

const facebookSettingsSchema = z.object({
  pageId: z.string().max(128).optional(),
  pageAccessToken: z.string().max(490).optional(),
  clearPageAccessToken: z.boolean().optional(),
  verifyToken: z.string().max(200).optional(),
  messengerAiEnabled: z.boolean().optional(),
  fbCommentAutoReplyEnabled: z.boolean().optional(),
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
    const settings = await getFacebookPublicSettings();
    return jsonWithCors(request, settings, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/facebook/settings] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load Facebook settings." },
      { status: 500 },
    );
  }
}

async function handleSave(request: NextRequest) {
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

  const parsed = facebookSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid settings payload." },
      { status: 400 },
    );
  }

  try {
    const updated = await saveFacebookSettings(parsed.data);
    return jsonWithCors(request, { ok: true, ...updated }, { status: 200 });
  } catch (error) {
    console.error("[PATCH /api/admin/facebook/settings] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to save Facebook settings." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  return handleSave(request);
}

export async function POST(request: NextRequest) {
  return handleSave(request);
}
