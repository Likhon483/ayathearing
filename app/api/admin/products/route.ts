import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { productUpsertSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rows = await db
      .select()
      .from(products)
      .orderBy(desc(products.is_active), desc(products.updated_at));

    return jsonWithCors(
      request,
      {
        products: rows.map((row) => ({
          ...row,
          updated_at: row.updated_at.toISOString(),
        })),
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET /api/admin/products] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load products." },
      { status: 500 },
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

  const parsed = productUpsertSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid product data." },
      { status: 400 },
    );
  }

  try {
    const existing = await db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.slug, parsed.data.slug))
      .limit(1);

    if (existing.length > 0) {
      return jsonWithCors(
        request,
        { error: `A product with slug "${parsed.data.slug}" already exists.` },
        { status: 409 },
      );
    }

    const [insertRes] = await db.insert(products).values(parsed.data);
    const createdRows = await db
      .select()
      .from(products)
      .where(eq(products.id, Number(insertRes.insertId)))
      .limit(1);

    const created = createdRows[0];
    return jsonWithCors(
      request,
      {
        ok: true,
        product: created
          ? { ...created, updated_at: created.updated_at.toISOString() }
          : null,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("[POST /api/admin/products] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to create product." },
      { status: 500 },
    );
  }
}
