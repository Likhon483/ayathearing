import { AdminShell } from "@/components/admin/admin-shell";
import { OrdersDashboard } from "@/components/admin/orders-dashboard";
import { queryAdminOrders } from "@/lib/admin-orders";
import { requireAdminPage } from "@/lib/auth";
import { getStoreUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function AdminOrdersPage() {
  const admin = await requireAdminPage();
  const initialData = await queryAdminOrders({ range: "all", status: "all", q: "" });

  return (
    <AdminShell admin={admin} storeUrl={getStoreUrl()}>
      <OrdersDashboard
        initialOrders={initialData.orders}
        initialSummary={initialData.summary}
      />
    </AdminShell>
  );
}
