import { asc, eq } from "drizzle-orm";
import { AdminShell } from "@/components/admin/admin-shell";
import { OrdersDashboard } from "@/components/admin/orders-dashboard";
import { db } from "@/db";
import { products } from "@/db/schema";
import { queryAdminOrders } from "@/lib/admin-orders";
import { requireAdminPage } from "@/lib/auth";
import { getStoreUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function AdminOrdersPage() {
  const admin = await requireAdminPage();
  const [initialData, activeProducts] = await Promise.all([
    queryAdminOrders({ range: "all", status: "all", source: "all", q: "" }),
    db
      .select({
        id: products.id,
        slug: products.slug,
        name: products.name,
        offer_price: products.offer_price,
        delivery_charge: products.delivery_charge,
        max_qty: products.max_qty,
      })
      .from(products)
      .where(eq(products.is_active, true))
      .orderBy(asc(products.id)),
  ]);

  return (
    <AdminShell admin={admin} storeUrl={getStoreUrl()}>
      <OrdersDashboard
        initialOrders={initialData.orders}
        initialSummary={initialData.summary}
        initialReporting={initialData.reporting}
        products={activeProducts}
      />
    </AdminShell>
  );
}
