import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { getCronSecret } from "@/lib/env";
import { retryPendingMetaEvents } from "@/lib/meta/capi";

export const dynamic = "force-dynamic";

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = getCronSecret();
  if (!expected) return false;

  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice(7).trim();
  if (!provided) return false;

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

async function handleCronRetry(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return jsonWithCors(
      request,
      { ok: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  try {
    const stats = await retryPendingMetaEvents(25);
    return jsonWithCors(
      request,
      { ok: true, ...stats },
      { status: 200 },
    );
  } catch (error) {
    console.error("[/api/cron/retry-meta] Failed:", error);
    return jsonWithCors(
      request,
      { ok: false, error: "Meta retry failed" },
      { status: 500 },
    );
  }
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  return handleCronRetry(request);
}

export async function POST(request: NextRequest) {
  return handleCronRetry(request);
}
