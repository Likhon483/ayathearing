import { asc, eq } from "drizzle-orm";
import { AdminShell } from "@/components/admin/admin-shell";
import { WhatsappInbox } from "@/components/admin/whatsapp-inbox";
import { db } from "@/db";
import { products } from "@/db/schema";
import { requireAdminPage } from "@/lib/auth";
import { getStoreUrl } from "@/lib/env";
import { listInboxConversations } from "@/lib/whatsapp/service";

export const dynamic = "force-dynamic";

export default async function AdminInboxPage() {
  const admin = await requireAdminPage();
  const [initialConversations, activeProducts] = await Promise.all([
    listInboxConversations({ status: "all", q: "", limit: 100 }),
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
      <WhatsappInbox
        initialConversations={initialConversations}
        products={activeProducts}
      />
    </AdminShell>
  );
}
