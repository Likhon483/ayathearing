import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers } from "@/db/schema";
import { setAdminSessionCookie, verifyPassword } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { checkRateLimit } from "@/lib/rate-limit";
import { adminLoginSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  try {
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip")?.trim() ||
      "unknown";

    const rate = checkRateLimit(`admin-login:${ip}`, 10, 10 * 60 * 1000);
    if (!rate.allowed) {
      return jsonWithCors(
        request,
        { error: "Too many login attempts. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonWithCors(request, { error: "Invalid request body." }, { status: 400 });
    }

    const parsed = adminLoginSchema.safeParse(body);
    if (!parsed.success) {
      return jsonWithCors(
        request,
        { error: parsed.error.issues[0]?.message ?? "Invalid credentials." },
        { status: 400 },
      );
    }

    const email = parsed.data.email.toLowerCase();
    const rows = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, email))
      .limit(1);

    const admin = rows[0];
    if (!admin || !admin.is_active) {
      return jsonWithCors(
        request,
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    const passwordMatches = await verifyPassword(parsed.data.password, admin.password_hash);
    if (!passwordMatches) {
      return jsonWithCors(
        request,
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    await setAdminSessionCookie({
      id: admin.id,
      name: admin.name,
      email: admin.email,
    });

    return jsonWithCors(
      request,
      {
        ok: true,
        admin: {
          id: admin.id,
          name: admin.name,
          email: admin.email,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[POST /api/admin/login] Error:", error);
    return jsonWithCors(
      request,
      { error: "Authentication failed due to a server error." },
      { status: 500 },
    );
  }
}
