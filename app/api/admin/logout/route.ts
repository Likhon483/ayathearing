import { NextRequest } from "next/server";
import { clearAdminSessionCookie } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  await clearAdminSessionCookie();
  return jsonWithCors(request, { ok: true }, { status: 200 });
}
