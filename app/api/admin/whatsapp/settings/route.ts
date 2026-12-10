import { NextRequest } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import {
  getAiAutoReplySettings,
  setAiAutoReplyEnabled,
} from "@/lib/whatsapp/settings";

export const dynamic = "force-dynamic";

const toggleSchema = z.object({
  enabled: z.boolean(),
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
    const settings = await getAiAutoReplySettings();
    return jsonWithCors(request, settings, { status: 200 });
  } catch (error) {
    console.error("[GET /api/admin/whatsapp/settings] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load AI auto-reply settings." },
      { status: 500 },
    );
  }
}

async function handleToggle(request: NextRequest) {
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

  const parsed = toggleSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: "enabled (boolean) is required." },
      { status: 400 },
    );
  }

  try {
    const updated = await setAiAutoReplyEnabled(parsed.data.enabled);
    return jsonWithCors(request, { ok: true, ...updated }, { status: 200 });
  } catch (error) {
    console.error("[PATCH /api/admin/whatsapp/settings] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to save AI auto-reply settings." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  return handleToggle(request);
}

export async function POST(request: NextRequest) {
  return handleToggle(request);
}
