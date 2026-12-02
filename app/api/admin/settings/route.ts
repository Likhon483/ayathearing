import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers } from "@/db/schema";
import {
  getAdminSession,
  hashPassword,
  setAdminSessionCookie,
  verifyPassword,
} from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import {
  changeAdminPasswordSchema,
  updateAdminProfileSchema,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  return jsonWithCors(request, { admin }, { status: 200 });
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

  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const action = record.action;

  try {
    if (action === "profile") {
      const parsed = updateAdminProfileSchema.safeParse(body);
      if (!parsed.success) {
        return jsonWithCors(
          request,
          { error: parsed.error.issues[0]?.message ?? "Invalid name." },
          { status: 400 },
        );
      }

      await db
        .update(adminUsers)
        .set({ name: parsed.data.name })
        .where(eq(adminUsers.id, admin.id));

      await setAdminSessionCookie({
        id: admin.id,
        name: parsed.data.name,
        email: admin.email,
      });

      return jsonWithCors(
        request,
        {
          ok: true,
          admin: {
            id: admin.id,
            name: parsed.data.name,
            email: admin.email,
          },
        },
        { status: 200 },
      );
    }

    if (action === "password") {
      const parsed = changeAdminPasswordSchema.safeParse(body);
      if (!parsed.success) {
        return jsonWithCors(
          request,
          { error: parsed.error.issues[0]?.message ?? "Invalid password payload." },
          { status: 400 },
        );
      }

      const rows = await db
        .select({ password_hash: adminUsers.password_hash })
        .from(adminUsers)
        .where(eq(adminUsers.id, admin.id))
        .limit(1);

      const userRow = rows[0];
      if (!userRow) {
        return jsonWithCors(request, { error: "Admin account not found." }, { status: 404 });
      }

      const validCurrent = await verifyPassword(
        parsed.data.current_password,
        userRow.password_hash,
      );
      if (!validCurrent) {
        return jsonWithCors(
          request,
          { error: "Current password is incorrect." },
          { status: 400 },
        );
      }

      const newHash = await hashPassword(parsed.data.new_password);
      await db
        .update(adminUsers)
        .set({ password_hash: newHash })
        .where(eq(adminUsers.id, admin.id));

      return jsonWithCors(
        request,
        { ok: true, message: "Password updated successfully." },
        { status: 200 },
      );
    }

    return jsonWithCors(
      request,
      { error: 'Invalid action. Expected "profile" or "password".' },
      { status: 400 },
    );
  } catch (error) {
    console.error("[PATCH /api/admin/settings] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to update settings." },
      { status: 500 },
    );
  }
}
