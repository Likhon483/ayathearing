"use client";

import { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Link2,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import type { AutoSendTrigger, MediaType } from "@/db/schema";
import { isMetaMediaStale } from "@/lib/whatsapp/media-utils";

export interface MediaVaultItem {
  id: number;
  title: string;
  media_type: MediaType;
  source_url: string | null;
  mime_type: string;
  caption: string | null;
  meta_media_id: string | null;
  meta_media_uploaded_at: string | null;
  auto_send_trigger: AutoSendTrigger;
  sort_order: number;
  created_at: string;
}

interface WhatsappMediaModalProps {
  open: boolean;
  items: MediaVaultItem[];
  onClose: () => void;
  onUpdated: (nextItems: MediaVaultItem[]) => void;
}

const TRIGGER_LABELS: Record<AutoSendTrigger, string> = {
  none: "Manual Only",
  photo: "Auto: Photo",
  video: "Auto: Video",
  both: "Auto: Photo & Video",
};

export function WhatsappMediaModal({
  open,
  items,
  onClose,
  onUpdated,
}: WhatsappMediaModalProps) {
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [autoTrigger, setAutoTrigger] = useState<AutoSendTrigger>("photo");
  const [uploadMode, setUploadMode] = useState<"file" | "url">("file");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [urlMediaType, setUrlMediaType] = useState<MediaType>("image");

  const [submitting, setSubmitting] = useState(false);
  const [busyItemId, setBusyItemId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reuploadInputRef = useRef<HTMLInputElement | null>(null);
  const [reuploadTargetId, setReuploadTargetId] = useState<number | null>(null);

  if (!open) return null;

  async function refreshList() {
    const res = await fetch("/api/admin/whatsapp/media");
    if (!res.ok) return;
    const data = (await res.json()) as { items?: MediaVaultItem[] };
    if (data.items) {
      onUpdated(data.items);
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!title.trim()) {
      setError("Please enter a short label (e.g., আসল বক্স ও ডিভাইস ছবি).");
      return;
    }

    if (uploadMode === "file" && !selectedFile) {
      setError("Please select a JPG/PNG/WebP image (<=5MB) or MP4 video (<=16MB).");
      return;
    }

    if (uploadMode === "url" && !sourceUrl.trim().startsWith("https://")) {
      setError("External URL must start with https://");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("title", title.trim());
      formData.append("auto_send_trigger", autoTrigger);
      if (caption.trim()) {
        formData.append("caption", caption.trim());
      }

      if (uploadMode === "file" && selectedFile) {
        formData.append("file", selectedFile);
      } else {
        formData.append("media_type", urlMediaType);
        formData.append("source_url", sourceUrl.trim());
      }

      const res = await fetch("/api/admin/whatsapp/media", {
        method: "POST",
        body: formData,
      });

      const data = (await res.json()) as {
        ok?: boolean;
        item?: MediaVaultItem;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.item) {
        setError(data.error ?? "Failed to upload media.");
        return;
      }

      setTitle("");
      setCaption("");
      setSelectedFile(null);
      setSourceUrl("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setSuccess(
        uploadMode === "file"
          ? `Uploaded "${data.item.title}" directly to Meta Cloud API (zero disk saved).`
          : `Saved "${data.item.title}" HTTPS media link.`,
      );
      await refreshList();
    } catch {
      setError("Network error uploading media.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTriggerChange(id: number, nextTrigger: AutoSendTrigger) {
    setBusyItemId(id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/admin/whatsapp/media", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, auto_send_trigger: nextTrigger }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Failed to update trigger.");
        return;
      }
      await refreshList();
    } catch {
      setError("Network error updating trigger.");
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleDelete(id: number) {
    setBusyItemId(id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/admin/whatsapp/media?id=${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Failed to delete media.");
        return;
      }
      setSuccess("Media item removed.");
      await refreshList();
    } catch {
      setError("Network error deleting media.");
    } finally {
      setBusyItemId(null);
    }
  }

  function triggerReupload(id: number) {
    setReuploadTargetId(id);
    if (reuploadInputRef.current) {
      reuploadInputRef.current.value = "";
      reuploadInputRef.current.click();
    }
  }

  async function handleReuploadFileSelected(
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    const targetId = reuploadTargetId;
    setReuploadTargetId(null);
    if (!file || !targetId) return;

    setBusyItemId(targetId);
    setError(null);
    setSuccess(null);
    try {
      const formData = new FormData();
      formData.append("reupload_id", String(targetId));
      formData.append("file", file);

      const res = await fetch("/api/admin/whatsapp/media", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Failed to refresh Meta Media ID.");
        return;
      }
      setSuccess("Refreshed 30-day Meta Media ID successfully.");
      await refreshList();
    } catch {
      setError("Network error refreshing Meta Media ID.");
    } finally {
      setBusyItemId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="WhatsApp Zero-Disk Media Vault"
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#DCE8EE] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E5EFF4] bg-[#F3F8FA] px-5 py-4">
          <div>
            <h2 className="text-base font-extrabold text-[#10334B] sm:text-lg">
              WhatsApp Zero-Disk Media Vault
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Files stream directly to Meta WhatsApp Cloud API — zero files saved on Hostinger disk.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Media Library"
            className="rounded-xl p-2 text-slate-500 transition hover:bg-white hover:text-[#10334B]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700">
              {success}
            </div>
          )}

          {/* Add Media Form */}
          <form
            onSubmit={handleCreateSubmit}
            className="space-y-3 rounded-2xl border border-[#DCE8EE] bg-[#F9FCFD] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-[#10334B]">
                Add Photo or Demo Video
              </span>

              <div className="inline-flex rounded-xl border border-[#D4E2EA] bg-white p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setUploadMode("file")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
                    uploadMode === "file"
                      ? "bg-[#138B89] text-white"
                      : "text-slate-600 hover:text-[#10334B]"
                  }`}
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>Direct Meta Upload</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMode("url")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
                    uploadMode === "url"
                      ? "bg-[#138B89] text-white"
                      : "text-slate-600 hover:text-[#10334B]"
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>HTTPS Link</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  Button Label / Title *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="যেমন: আসল ছবি"
                  maxLength={120}
                  className="w-full rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-base text-[#102A3D] outline-none focus:border-[#138B89]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  AI Auto-Send Trigger
                </label>
                <select
                  value={autoTrigger}
                  onChange={(e) =>
                    setAutoTrigger(e.target.value as AutoSendTrigger)
                  }
                  className="w-full rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-base text-[#102A3D] outline-none focus:border-[#138B89]"
                >
                  <option value="photo">Auto-Send on Photo Request</option>
                  <option value="video">Auto-Send on Video Request</option>
                  <option value="both">Auto-Send on Photo & Video</option>
                  <option value="none">Manual Only (1-Click Pill)</option>
                </select>
              </div>
            </div>

            {uploadMode === "file" ? (
              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  Select Image (JPG/PNG/WebP max 5MB) or Video (MP4 max 16MB) *
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-xl border border-dashed border-[#B7D0DC] bg-white px-3 py-2 text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-[#E6F4F3] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#0E6E6C]"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Media Type
                  </label>
                  <select
                    value={urlMediaType}
                    onChange={(e) =>
                      setUrlMediaType(e.target.value as MediaType)
                    }
                    className="w-full rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-base text-[#102A3D] outline-none focus:border-[#138B89]"
                  >
                    <option value="image">Image</option>
                    <option value="video">Video (MP4)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Public HTTPS URL *
                  </label>
                  <input
                    type="url"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://cdn.example.com/ayat-device.jpg"
                    className="w-full rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-base text-[#102A3D] outline-none focus:border-[#138B89]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Optional Caption (Bangla / English)
              </label>
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="যেমন: AYAT Premium Hearing Aid — এক চার্জে ৫০ ঘণ্টা"
                maxLength={500}
                className="w-full rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-base text-[#102A3D] outline-none focus:border-[#138B89]"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#10334B] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#184768] disabled:opacity-50"
              >
                <UploadCloud className="h-4 w-4" />
                <span>
                  {submitting
                    ? "Uploading to Meta..."
                    : uploadMode === "file"
                      ? "Upload to Meta Vault"
                      : "Save HTTPS Media"}
                </span>
              </button>
            </div>
          </form>

          {/* Saved Items List */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
              Saved Media Items ({items.length})
            </h3>

            <input
              ref={reuploadInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4"
              onChange={(e) => void handleReuploadFileSelected(e)}
              className="hidden"
            />

            {items.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#D4E2EA] p-6 text-center text-xs text-slate-500">
                No media saved yet. Upload your product photo or 15-second demo video above to enable 1-click quick send and automatic customer delivery.
              </p>
            ) : (
              items.map((item) => {
                const stale =
                  item.meta_media_id !== null &&
                  isMetaMediaStale(item.meta_media_uploaded_at);
                const busy = busyItemId === item.id;

                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-2xl border border-[#DCE8EE] bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#E6F4F3] text-[#0E6E6C]">
                          {item.media_type === "video" ? (
                            <Film className="h-4 w-4" />
                          ) : (
                            <ImageIcon className="h-4 w-4" />
                          )}
                        </span>
                        <p className="truncate text-sm font-bold text-[#10334B]">
                          {item.title}
                        </p>
                        {item.meta_media_id ? (
                          stale ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                              <AlertTriangle className="h-3 w-3" />
                              <span>25+ Days Old — Refresh</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Meta ID Ready</span>
                            </span>
                          )
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700 ring-1 ring-sky-200">
                            <Link2 className="h-3 w-3" />
                            <span>HTTPS URL</span>
                          </span>
                        )}
                      </div>

                      {item.caption && (
                        <p className="truncate text-xs text-slate-600">
                          Caption: {item.caption}
                        </p>
                      )}
                      {item.meta_media_id && (
                        <p className="truncate font-mono text-[10px] text-slate-400">
                          Meta Media ID: {item.meta_media_id}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Auto trigger for ${item.title}`}
                        value={item.auto_send_trigger}
                        disabled={busy}
                        onChange={(e) =>
                          void handleTriggerChange(
                            item.id,
                            e.target.value as AutoSendTrigger,
                          )
                        }
                        className="min-h-[38px] rounded-xl border border-[#D4E2EA] bg-white px-2.5 text-xs font-semibold text-[#10334B] outline-none focus:border-[#138B89]"
                      >
                        {(Object.keys(TRIGGER_LABELS) as AutoSendTrigger[]).map(
                          (key) => (
                            <option key={key} value={key}>
                              {TRIGGER_LABELS[key]}
                            </option>
                          ),
                        )}
                      </select>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => triggerReupload(item.id)}
                        title="Re-upload file to refresh 30-day Meta Media ID"
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#D4E2EA] bg-white px-2.5 text-xs font-bold text-[#10334B] transition hover:bg-[#F3F8FA] disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`}
                        />
                        <span>Refresh ID</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(item.id)}
                        aria-label={`Delete ${item.title}`}
                        className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
