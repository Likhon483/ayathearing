import { NextRequest } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { getAdminSession } from "@/lib/auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { productUpdateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const admin = await getAdminSession();
  if (!admin) {
    return jsonWithCors(request, { error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const productId = Number(id);
  if (!Number.isInteger(productId) || productId <= 0) {
    return jsonWithCors(request, { error: "Invalid product id." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = productUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      request,
      { error: parsed.error.issues[0]?.message ?? "Invalid product update payload." },
      { status: 400 },
    );
  }

  try {
    const existingRows = await db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);

    if (existingRows.length === 0) {
      return jsonWithCors(request, { error: "Product not found." }, { status: 404 });
    }

    if (parsed.data.slug) {
      const slugConflict = await db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.slug, parsed.data.slug), ne(products.id, productId)))
        .limit(1);

      if (slugConflict.length > 0) {
        return jsonWithCors(
          request,
          { error: `Another product already uses slug "${parsed.data.slug}".` },
          { status: 409 },
        );
      }
    }

    await db
      .update(products)
      .set(parsed.data)
      .where(eq(products.id, productId));

    const updatedRows = await db
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);

    const updated = updatedRows[0];
    return jsonWithCors(
      request,
      {
        ok: true,
        product: updated
          ? { ...updated, updated_at: updated.updated_at.toISOString() }
          : null,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[PATCH /api/admin/products/[id]] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to update product." },
      { status: 500 },
    );
  }
}
