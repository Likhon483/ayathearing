"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";

export interface FbCommentLogItem {
  id: number;
  comment_id: string;
  post_id: string | null;
  commenter_id: string;
  commenter_name: string | null;
  comment_text: string;
  public_reply_text: string | null;
  private_dm_sent: boolean;
  private_dm_text: string | null;
  status: string;
  error_message: string | null;
  created_at: string;
}

interface FbCommentsModalProps {
  open: boolean;
  onClose: () => void;
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-BD", {
      timeZone: "Asia/Dhaka",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function FbCommentsModal({ open, onClose }: FbCommentsModalProps) {
  const [logs, setLogs] = useState<FbCommentLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/facebook/comments");
      const data = (await res.json()) as {
        logs?: FbCommentLogItem[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Failed to load comment logs.");
        return;
      }
      setLogs(data.logs ?? []);
    } catch {
      setError("Network error loading Facebook comment logs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadLogs();
    }
  }, [open, loadLogs]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Facebook Page Comment Logs"
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#DCE8EE] bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[#E5EFF4] bg-[#F3F8FA] px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-[#10334B] sm:text-lg">
              <MessageCircle className="h-5 w-5 text-blue-600" />
              <span>Facebook Page Comment Auto-Replies</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Audit log of Page comment auto-replies and automatic Private Messenger DMs.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D4E2EA] bg-white px-3 text-xs font-bold text-[#10334B] hover:bg-slate-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close FB Comments"
              className="rounded-xl p-2 text-slate-500 transition hover:bg-white hover:text-[#10334B]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {error}
            </div>
          )}

          {!loading && logs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#D4E2EA] p-6 text-center text-xs text-slate-500">
              No Facebook Page comments logged yet.
            </p>
          ) : (
            logs.map((item) => (
              <div
                key={item.id}
                className="space-y-2 rounded-2xl border border-[#DCE8EE] bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-extrabold text-[#10334B]">
                      {item.commenter_name || item.commenter_id}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ${
                        item.status === "replied"
                          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          : item.status === "error"
                            ? "bg-rose-50 text-rose-700 ring-rose-200"
                            : "bg-slate-100 text-slate-600 ring-slate-200"
                      }`}
                    >
                      {item.status === "replied" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : item.status === "skipped_spam" ? (
                        <ShieldAlert className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      <span>{item.status}</span>
                    </span>

                    {item.private_dm_sent && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
                        Private DM Sent
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {formatDateTime(item.created_at)}
                  </span>
                </div>

                <div className="rounded-xl bg-[#F3F8FA] px-3 py-2 text-xs text-[#102A3D]">
                  <span className="font-bold text-slate-500">Comment:</span>{" "}
                  {item.comment_text}
                </div>

                {item.public_reply_text && (
                  <div className="rounded-xl bg-emerald-50/60 px-3 py-2 text-xs text-[#065F46]">
                    <span className="font-bold">Public Reply:</span>{" "}
                    {item.public_reply_text}
                  </div>
                )}

                {item.error_message && (
                  <div className="rounded-xl bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                    {item.error_message}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
