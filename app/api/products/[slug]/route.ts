import { NextRequest } from "next/server";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { findActiveProductBySlugOrAlias } from "@/lib/products";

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
    let decodedSlug = slug;
    try {
      decodedSlug = decodeURIComponent(slug);
    } catch {
      decodedSlug = slug;
    }

    const cleanSlug = decodedSlug.trim();
    if (!cleanSlug || /[<>`]/.test(cleanSlug)) {
      return jsonWithCors(
        request,
        { error: "Invalid product identifier." },
        { status: 400 },
      );
    }

    const product = await findActiveProductBySlugOrAlias(cleanSlug);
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
        slug: product.slug,
        name: product.name,
        subtitle: product.subtitle,
        offer_price: product.offer_price,
        regular_price: product.regular_price,
        delivery_charge: product.delivery_charge,
        warranty_text: product.warranty_text,
        delivery_time_text: product.delivery_time_text,
        max_qty: product.max_qty,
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
