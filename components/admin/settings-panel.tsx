"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, KeyRound, ShieldCheck, User } from "lucide-react";

interface SettingsPanelProps {
  admin: {
    id: number;
    name: string;
    email: string;
  };
  integrations: {
    metaPixelConfigured: boolean;
    metaCapiConfigured: boolean;
    metaTestMode: boolean;
    cronSecretConfigured: boolean;
    allowedOrigins: string[];
  };
}

export function SettingsPanel({ admin, integrations }: SettingsPanelProps) {
  const router = useRouter();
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
