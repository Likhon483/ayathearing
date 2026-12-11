"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, Code2, Copy, KeyRound, MessageCircle, PlugZap, ShieldCheck, User } from "lucide-react";
import type { FacebookPublicSettings } from "@/lib/facebook/settings";

interface SettingsPanelProps {
  admin: {
    id: number;
    name: string;
    email: string;
  };
  appUrl: string;
  facebook: FacebookPublicSettings;
  integrations: {
    metaPixelConfigured: boolean;
    metaCapiConfigured: boolean;
    metaTestMode: boolean;
    cronSecretConfigured: boolean;
    allowedOrigins: string[];
  };
}

export function SettingsPanel({
  admin,
  appUrl,
  facebook,
  integrations,
}: SettingsPanelProps) {
  const router = useRouter();
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [fbWebhookCopied, setFbWebhookCopied] = useState(false);
  const [fbPageId, setFbPageId] = useState(facebook.pageId);
  const [fbVerifyToken, setFbVerifyToken] = useState(facebook.verifyToken);
  const [fbAccessTokenInput, setFbAccessTokenInput] = useState("");
  const [fbHasToken, setFbHasToken] = useState(facebook.hasPageAccessToken);
  const [fbTokenMasked, setFbTokenMasked] = useState(facebook.pageAccessTokenMasked);
  const [fbMessengerAi, setFbMessengerAi] = useState(facebook.messengerAiEnabled);
  const [fbCommentAi, setFbCommentAi] = useState(facebook.fbCommentAutoReplyEnabled);
  const [fbSaving, setFbSaving] = useState(false);
  const [fbTesting, setFbTesting] = useState(false);
  const [fbMessage, setFbMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [name, setName] = useState(admin.name);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleProfileSubmit(e: React.FormEvent) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileMessage(null);

    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "profile", name }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setProfileMessage({
          type: "err",
          text: data.error ?? "Failed to update display name.",
        });
        return;
      }
      setProfileMessage({
        type: "ok",
        text: "Display name updated successfully.",
      });
      router.refresh();
    } catch {
      setProfileMessage({
        type: "err",
        text: "Network error while saving profile.",
      });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPasswordMessage(null);

    if (newPassword !== confirmPassword) {
      setPasswordMessage({
        type: "err",
        text: "New password and confirmation do not match.",
      });
      return;
    }

    setPasswordSaving(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "password",
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setPasswordMessage({
          type: "err",
          text: data.error ?? "Failed to change password.",
        });
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMessage({
        type: "ok",
        text: "Password updated in MySQL. Use your new password on next login.",
      });
    } catch {
      setPasswordMessage({
        type: "err",
        text: "Network error while updating password.",
      });
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleSaveFacebook(e: React.FormEvent) {
    e.preventDefault();
    setFbSaving(true);
    setFbMessage(null);
    try {
      const res = await fetch("/api/admin/facebook/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageId: fbPageId.trim(),
          verifyToken: fbVerifyToken.trim(),
          ...(fbAccessTokenInput.trim()
            ? { pageAccessToken: fbAccessTokenInput.trim() }
            : {}),
          messengerAiEnabled: fbMessengerAi,
          fbCommentAutoReplyEnabled: fbCommentAi,
        }),
      });
      const data = (await res.json()) as FacebookPublicSettings & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFbMessage({
          type: "err",
          text: data.error ?? "Failed to save Facebook settings.",
        });
        return;
      }
      setFbAccessTokenInput("");
      setFbHasToken(data.hasPageAccessToken);
      setFbTokenMasked(data.pageAccessTokenMasked);
      setFbMessage({
        type: "ok",
        text: "Facebook Page & Messenger settings saved.",
      });
      router.refresh();
    } catch {
      setFbMessage({
        type: "err",
        text: "Network error saving Facebook settings.",
      });
    } finally {
      setFbSaving(false);
    }
  }

  async function handleTestFacebookConnection() {
    setFbTesting(true);
    setFbMessage(null);
    try {
      const res = await fetch("/api/admin/facebook/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(fbAccessTokenInput.trim()
            ? { pageAccessToken: fbAccessTokenInput.trim() }
            : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        pageId?: string;
        pageName?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFbMessage({
          type: "err",
          text: data.error ?? "Facebook connection test failed.",
        });
        return;
      }
      if (!fbPageId.trim() && data.pageId) {
        setFbPageId(data.pageId);
      }
      setFbMessage({
        type: "ok",
        text: `Connected to Page: ${data.pageName} (ID: ${data.pageId})`,
      });
    } catch {
      setFbMessage({
        type: "err",
        text: "Network error testing Facebook connection.",
      });
    } finally {
      setFbTesting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-[#10334B]">
          Admin Settings
        </h1>
        <p className="text-sm text-slate-600">
          Update your display name and MySQL admin password without editing server files.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Profile Card */}
        <div className="rounded-2xl border border-[#D7E6EE] bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F4F4] text-[#138B89]">
              <User className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#10334B]">
                Profile Information
              </h2>
              <p className="text-xs text-slate-500">Account: {admin.email}</p>
            </div>
          </div>

          {profileMessage && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                profileMessage.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {profileMessage.text}
            </div>
          )}

          <form onSubmit={handleProfileSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="admin-name"
                className="mb-1 block text-xs font-bold text-[#10334B]"
              >
                Display Name
              </label>
              <input
                id="admin-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={profileSaving}
              className="rounded-xl bg-[#10334B] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#138B89] disabled:opacity-60"
            >
              {profileSaving ? "Saving..." : "Update Display Name"}
            </button>
          </form>
        </div>

        {/* Password Card */}
        <div className="rounded-2xl border border-[#D7E6EE] bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF6DF] text-[#B87D0B]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#10334B]">
                Change Password
              </h2>
              <p className="text-xs text-slate-500">
                Stored securely with bcryptjs in MySQL
              </p>
            </div>
          </div>

          {passwordMessage && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                passwordMessage.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              {passwordMessage.text}
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="current-password"
                className="mb-1 block text-xs font-bold text-[#10334B]"
              >
                Current Password
              </label>
              <input
                id="current-password"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <div>
              <label
                htmlFor="new-password"
                className="mb-1 block text-xs font-bold text-[#10334B]"
              >
                New Password (min 8 chars)
              </label>
              <input
                id="new-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="mb-1 block text-xs font-bold text-[#10334B]"
              >
                Confirm New Password
              </label>
              <input
                id="confirm-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <button
              type="submit"
              disabled={passwordSaving}
              className="rounded-xl bg-[#138B89] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#0F716F] disabled:opacity-60"
            >
              {passwordSaving ? "Updating..." : "Change Password"}
            </button>
          </form>
        </div>
      </div>

      {/* Integration Status Overview */}
      <div className="rounded-2xl border border-[#D7E6EE] bg-white p-6 shadow-xs">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF4F8] text-[#10334B]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#10334B]">
              Production Integration Status
            </h2>
            <p className="text-xs text-slate-500">
              Runtime environment readiness (no secrets exposed)
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatusItem
            label="Meta Pixel ID"
            configured={integrations.metaPixelConfigured}
          />
          <StatusItem
            label="Meta CAPI Token"
            configured={integrations.metaCapiConfigured}
          />
          <StatusItem
            label="Meta Test Mode"
            configured={integrations.metaTestMode}
            inactiveText="Production (Disabled)"
            activeText="Test Code Active"
          />
          <StatusItem
            label="Cron Retry Secret"
            configured={integrations.cronSecretConfigured}
          />
        </div>

        <div className="mt-4 rounded-xl bg-[#F3F8FA] p-3.5 text-xs text-slate-600">
          <span className="font-bold text-[#10334B]">Allowed CORS Origins:</span>{" "}
          <span className="font-mono">{integrations.allowedOrigins.join(", ")}</span>
        </div>
      </div>

      {/* Landing Page Pixel & CAPI Snippet Card */}
      <div className="rounded-2xl border border-[#D7E6EE] bg-white p-6 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F4F4] text-[#138B89]">
              <Code2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#10334B]">
                Landing Page Pixel &amp; CAPI Snippet
              </h2>
              <p className="text-xs text-slate-500">
                Embed this 1-line script on ayathearingcare.com for full-funnel deduplicated Meta CAPI tracking (PageView, ViewContent, Contact, InitiateCheckout, Lead &amp; Purchase).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const snippet = `<script src="${appUrl}/ayat-connect.js" defer></script>`;
              void navigator.clipboard.writeText(snippet).then(() => {
                setSnippetCopied(true);
                setTimeout(() => setSnippetCopied(false), 2500);
              });
            }}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#10334B] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#138B89]"
          >
            {snippetCopied ? (
              <>
                <Check className="h-4 w-4 text-emerald-300" />
                <span>Copied!</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                <span>Copy 1-Line Script</span>
              </>
            )}
          </button>
        </div>

        <pre className="overflow-x-auto rounded-xl border border-[#DCE8EE] bg-[#0B2335] px-4 py-3 font-mono text-xs text-emerald-300">
          {`<script src="${appUrl}/ayat-connect.js" defer></script>`}
        </pre>

        <p className="mt-3 text-xs text-slate-600">
          Product-bound script tag:{" "}
          <code className="rounded bg-[#F3F8FA] px-1.5 py-0.5 font-mono text-[11px] text-[#10334B]">
            {`<script src="${appUrl}/ayat-connect.js" data-product="AYAT Premium Hearing Aid" defer></script>`}
          </code>
        </p>
      </div>

      {/* Facebook Page & Messenger Integration Card */}
      <div className="rounded-2xl border border-[#D7E6EE] bg-white p-6 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#10334B]">
                Facebook Page &amp; Messenger Integration
              </h2>
              <p className="text-xs text-slate-500">
                Configure Messenger DM bot, Page Feed comment auto-replies, and private DM follow-up.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={fbTesting}
            onClick={() => void handleTestFacebookConnection()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-800 transition hover:bg-blue-100 disabled:opacity-60"
          >
            <PlugZap className="h-4 w-4" />
            <span>{fbTesting ? "Testing..." : "Test Page Connection"}</span>
          </button>
        </div>

        <div className="mb-4 rounded-xl border border-[#DCE8EE] bg-[#F3F8FA] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Webhook Callback URL
              </p>
              <code className="mt-0.5 block break-all font-mono text-xs font-semibold text-[#10334B]">
                {`${appUrl}/api/webhooks/facebook`}
              </code>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  .writeText(`${appUrl}/api/webhooks/facebook`)
                  .then(() => {
                    setFbWebhookCopied(true);
                    setTimeout(() => setFbWebhookCopied(false), 2000);
                  });
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D4E2EA] bg-white px-3 py-1.5 text-xs font-bold text-[#10334B] hover:bg-slate-50"
            >
              {fbWebhookCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy URL</span>
                </>
              )}
            </button>
          </div>
        </div>

        {fbMessage && (
          <div
            className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              fbMessage.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {fbMessage.text}
          </div>
        )}

        <form onSubmit={handleSaveFacebook} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="fb-page-id"
                className="mb-1 block text-xs font-bold text-[#10334B]"
              >
                Facebook Page ID
              </label>
              <input
                id="fb-page-id"
                type="text"
                value={fbPageId}
                onChange={(e) => setFbPageId(e.target.value)}
                placeholder="e.g. 123456789012345"
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <div>
              <label
                htmlFor="fb-verify-token"
                className="mb-1 block text-xs font-bold text-[#10334B]"
              >
                Webhook Verify Token (falls back to WHATSAPP_VERIFY_TOKEN)
              </label>
              <input
                id="fb-verify-token"
                type="text"
                value={fbVerifyToken}
                onChange={(e) => setFbVerifyToken(e.target.value)}
                placeholder="ayat_fb_verify_token"
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="fb-page-token"
              className="mb-1 block text-xs font-bold text-[#10334B]"
            >
              Facebook Page Access Token{" "}
              {fbHasToken && fbTokenMasked && (
                <span className="ml-1 font-mono font-normal text-emerald-700">
                  (Saved: {fbTokenMasked})
                </span>
              )}
            </label>
            <input
              id="fb-page-token"
              type="password"
              autoComplete="off"
              value={fbAccessTokenInput}
              onChange={(e) => setFbAccessTokenInput(e.target.value)}
              placeholder={
                fbHasToken
                  ? "Leave blank to keep existing Page Access Token, or paste new token..."
                  : "Paste long-lived Page Access Token..."
              }
              className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3.5 py-2.5 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-[#10334B]">
              <input
                type="checkbox"
                checked={fbMessengerAi}
                onChange={(e) => setFbMessengerAi(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#138B89]"
              />
              <span>Messenger AI Auto-Reply Enabled</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-[#10334B]">
              <input
                type="checkbox"
                checked={fbCommentAi}
                onChange={(e) => setFbCommentAi(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#138B89]"
              />
              <span>FB Page Comment Auto-Reply &amp; Private DM Enabled</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={fbSaving}
            className="rounded-xl bg-[#10334B] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#138B89] disabled:opacity-60"
          >
            {fbSaving ? "Saving..." : "Save Facebook Settings"}
          </button>
        </form>
      </div>
    </div>
  );
}

function StatusItem({
  label,
  configured,
  activeText = "Configured",
  inactiveText = "Not Set",
}: {
  label: string;
  configured: boolean;
  activeText?: string;
  inactiveText?: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-[#F8FBFD] px-3.5 py-2.5">
      <span className="text-xs font-bold text-[#10334B]">{label}</span>
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
          configured
            ? "bg-emerald-50 text-emerald-700"
            : "bg-slate-100 text-slate-500"
        }`}
      >
        {configured && <CheckCircle2 className="h-3 w-3" />}
        {configured ? activeText : inactiveText}
      </span>
    </div>
  );
}
