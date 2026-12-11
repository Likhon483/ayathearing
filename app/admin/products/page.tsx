import { desc } from "drizzle-orm";
import { AdminShell } from "@/components/admin/admin-shell";
import {
  ProductsManager,
  type AdminProductItem,
} from "@/components/admin/products-manager";
import { db } from "@/db";
import { products } from "@/db/schema";
import { requireAdminPage } from "@/lib/auth";
import { getAppUrl, getStoreUrl } from "@/lib/env";
import { getProductGalleryImages } from "@/lib/products";

export const dynamic = "force-dynamic";

export default async function AdminProductsPage() {
  const admin = await requireAdminPage();
  const storeUrl = getStoreUrl();
  const rows = await db
    .select()
    .from(products)
    .orderBy(desc(products.is_active), desc(products.updated_at));

  const serialized: AdminProductItem[] = rows.map((row) => ({
    ...row,
    updated_at: row.updated_at.toISOString(),
  }));

  const galleryEntries = await Promise.all(
    serialized.map(async (p) => [
      p.slug,
      await getProductGalleryImages(p.slug),
    ] as const),
  );
  const initialGalleries = Object.fromEntries(galleryEntries);

  return (
    <AdminShell admin={admin} storeUrl={storeUrl}>
      <ProductsManager
        initialProducts={serialized}
        initialGalleries={initialGalleries}
        appUrl={getAppUrl()}
        storeUrl={storeUrl}
      />
    </AdminShell>
  );
}
