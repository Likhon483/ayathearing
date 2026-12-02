import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  try {
    await db.execute(sql`SELECT 1`);
    return jsonWithCors(
      request,
      { ok: true, service: "ayathearingcare-api", timestamp: new Date().toISOString() },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET /api/health] Database health check failed:", error);
    return jsonWithCors(
      request,
      { ok: false, error: "Database unavailable" },
      { status: 503 },
    );
  }
}
