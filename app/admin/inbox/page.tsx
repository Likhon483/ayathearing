import { asc, eq } from "drizzle-orm";
import { AdminShell } from "@/components/admin/admin-shell";
import { WhatsappInbox } from "@/components/admin/whatsapp-inbox";
import { db } from "@/db";
import { products } from "@/db/schema";
import { requireAdminPage } from "@/lib/auth";
import { getGeminiApiKey, getStoreUrl, getWhatsAppConfig } from "@/lib/env";
import { getFacebookPublicSettings } from "@/lib/facebook/settings";
import { listWhatsAppMedia } from "@/lib/whatsapp/media";
import { ensureWhatsAppSchemaReady } from "@/lib/whatsapp/schema-guard";
import {
  listInboxConversations,
  type InboxConversationSummary,
} from "@/lib/whatsapp/service";
import {
  getAiAutoReplySettings,
  type AiAutoReplySettings,
} from "@/lib/whatsapp/settings";

export const dynamic = "force-dynamic";

export default async function AdminInboxPage() {
  const admin = await requireAdminPage();
  let initialWarning: string | null = null;

  await ensureWhatsAppSchemaReady().catch((error) => {
    console.error("[/admin/inbox] Self-healing schema check failed:", error);
  });

  const hasGeminiKey = getGeminiApiKey().length > 0;
  const wa = getWhatsAppConfig();
  const fallbackAiSettings: AiAutoReplySettings = {
    enabled: hasGeminiKey,
    hasGeminiKey,
    geminiConfigured: hasGeminiKey,
    whatsappSendConfigured:
      wa.phoneNumberId.trim().length > 0 && wa.accessToken.trim().length > 0,
    lastStatus: null,
    lastDiagnostic: null,
    lastDiagnosticAt: null,
  };

  const [
    initialConversations,
    activeProducts,
    initialAiAutoReply,
    initialMediaRows,
    initialFacebookSettings,
  ] = await Promise.all([
    listInboxConversations({ status: "all", q: "", limit: 100 }).catch(
      (error): InboxConversationSummary[] => {
        console.error("[/admin/inbox] Failed loading conversations:", error);
        initialWarning =
          "WhatsApp Inbox database tables/columns could not be loaded automatically. Apply pending SQL migrations in phpMyAdmin if conversations do not appear.";
        return [];
      },
    ),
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
      .orderBy(asc(products.id))
      .catch((error) => {
        console.error("[/admin/inbox] Failed loading products:", error);
        return [];
      }),
    getAiAutoReplySettings().catch((error) => {
      console.error("[/admin/inbox] Failed loading AI settings:", error);
      return fallbackAiSettings;
    }),
    listWhatsAppMedia().catch((error) => {
      console.error("[/admin/inbox] Failed loading media vault:", error);
      return [];
    }),
    getFacebookPublicSettings().catch(() => ({
      pageId: "",
      verifyToken: "",
      hasPageAccessToken: false,
      pageAccessTokenMasked: null,
      messengerAiEnabled: true,
      fbCommentAutoReplyEnabled: true,
      facebookConfigured: false,
    })),
  ]);

  const initialMediaItems = initialMediaRows.map((item) => ({
    ...item,
    meta_media_uploaded_at: item.meta_media_uploaded_at
      ? item.meta_media_uploaded_at.toISOString()
      : null,
    created_at: item.created_at.toISOString(),
  }));

  return (
    <AdminShell admin={admin} storeUrl={getStoreUrl()}>
      <WhatsappInbox
        initialConversations={initialConversations}
        products={activeProducts}
        initialAiAutoReply={initialAiAutoReply}
        initialMediaItems={initialMediaItems}
        initialFacebookSettings={{
          messengerAiEnabled: initialFacebookSettings.messengerAiEnabled,
          fbCommentAutoReplyEnabled:
            initialFacebookSettings.fbCommentAutoReplyEnabled,
        }}
        initialWarning={initialWarning}
      />
    </AdminShell>
  );
}
