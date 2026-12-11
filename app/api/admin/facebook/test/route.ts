import { NextRequest } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { testFacebookPageConnection } from "@/lib/facebook/settings";

export const dynamic = "force-dynamic";

const testSchema = z.object({
  pageAccessToken: z.string().max(490).optional(),
});

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return jsonWithCors(request, { error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = testSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(request, { error: "Invalid request." }, { status: 400 });
  }

  const result = await testFacebookPageConnection({
    pageAccessToken: parsed.data.pageAccessToken?.trim() || undefined,
  });

  if (!result.ok) {
    return jsonWithCors(request, { ok: false, error: result.error }, { status: 400 });
  }

  return jsonWithCors(
    request,
    { ok: true, pageId: result.pageId, pageName: result.pageName },
    { status: 200 },
  );
}
