import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const normalizedSlug = slug.trim().toLowerCase();

    if (!normalizedSlug || !/^[a-z0-9-]+$/.test(normalizedSlug)) {
      return jsonWithCors(
        request,
        { error: "Invalid product slug." },
        { status: 400 },
      );
    }

    const rows = await db
      .select({
        slug: products.slug,
        name: products.name,
        subtitle: products.subtitle,
        offer_price: products.offer_price,
        regular_price: products.regular_price,
        delivery_charge: products.delivery_charge,
        warranty_text: products.warranty_text,
        delivery_time_text: products.delivery_time_text,
        max_qty: products.max_qty,
      })
      .from(products)
      .where(and(eq(products.slug, normalizedSlug), eq(products.is_active, true)))
      .limit(1);

    const product = rows[0];
    if (!product) {
      return jsonWithCors(
        request,
        { error: "Product not found." },
        { status: 404 },
      );
    }

    return jsonWithCors(
      request,
      {
        ...product,
        currency: "BDT",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      },
    );
  } catch (error) {
    console.error("[GET /api/products/[slug]] Error:", error);
    return jsonWithCors(
      request,
      { error: "Failed to load product details." },
      { status: 500 },
    );
  }
}
