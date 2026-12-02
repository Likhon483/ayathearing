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

export const dynamic = "force-dynamic";

export default async function AdminProductsPage() {
  const admin = await requireAdminPage();
  const rows = await db
    .select()
    .from(products)
    .orderBy(desc(products.is_active), desc(products.updated_at));

  const serialized: AdminProductItem[] = rows.map((row) => ({
    ...row,
    updated_at: row.updated_at.toISOString(),
  }));

  return (
    <AdminShell admin={admin} storeUrl={getStoreUrl()}>
      <ProductsManager initialProducts={serialized} appUrl={getAppUrl()} />
    </AdminShell>
  );
}
