import { AdminShell } from "@/components/admin/admin-shell";
import { SettingsPanel } from "@/components/admin/settings-panel";
import { requireAdminPage } from "@/lib/auth";
import {
  getAllowedOrigins,
  getAppUrl,
  getCronSecret,
  getMetaConfig,
  getStoreUrl,
} from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const admin = await requireAdminPage();
  const meta = getMetaConfig();

  return (
    <AdminShell admin={admin} storeUrl={getStoreUrl()}>
      <SettingsPanel
        admin={admin}
        appUrl={getAppUrl()}
        integrations={{
          metaPixelConfigured: Boolean(meta.pixelId),
          metaCapiConfigured: Boolean(meta.accessToken),
          metaTestMode: Boolean(meta.testEventCode),
          cronSecretConfigured: Boolean(getCronSecret()),
          allowedOrigins: getAllowedOrigins(),
        }}
      />
    </AdminShell>
  );
}
