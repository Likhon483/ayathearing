"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Megaphone,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  UserCheck,
} from "lucide-react";
import { FbCommentsModal } from "@/components/admin/fb-comments-modal";
import {
  WhatsappMediaModal,
  type MediaVaultItem,
} from "@/components/admin/whatsapp-media-modal";
import {
  WhatsappOrderModal,
  type AdminProductOption,
  type WhatsappOrderPrefill,
} from "@/components/admin/whatsapp-order-modal";
import type { WhatsappConversationStatus } from "@/db/schema";
import { normalizeAsciiDigits, normalizeBdPhone } from "@/lib/validation";
import type {
  InboxConversationDetail,
  InboxConversationSummary,
  InboxMessageItem,
} from "@/lib/whatsapp/service";
import type { AiAutoReplySettings } from "@/lib/whatsapp/settings";

interface WhatsappInboxProps {
  initialConversations: InboxConversationSummary[];
  products: AdminProductOption[];
  initialAiAutoReply: AiAutoReplySettings;
  initialMediaItems?: MediaVaultItem[];
  initialFacebookSettings?: {
    messengerAiEnabled: boolean;
    fbCommentAutoReplyEnabled: boolean;
  };
  initialWarning?: string | null;
}

const CHANNEL_FILTERS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All Channels" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "messenger", label: "Messenger" },
];

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "ordered", label: "Ordered" },
  { value: "closed", label: "Closed" },
];

const CONVERSATION_STATUS_BADGE: Record<WhatsappConversationStatus, string> = {
  open: "bg-sky-50 text-sky-700 ring-sky-200",
  ordered: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  closed: "bg-slate-100 text-slate-600 ring-slate-200",
};

function formatChatTime(iso: string): string {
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

function toDisplayPhone(
  waPhone: string,
  channel?: string,
  externalUserId?: string | null,
): string {
  if (channel === "messenger" || waPhone.startsWith("fb:")) {
    return `FB PSID: ${externalUserId || waPhone.replace(/^fb:/, "")}`;
  }
  return normalizeBdPhone(waPhone) ?? waPhone;
}

function extractPhoneFromChatMessages(msgs: InboxMessageItem[]): string {
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (!m || m.direction !== "inbound") continue;
    const matches = normalizeAsciiDigits(m.body).match(
      /(?:\+?88)?\s*01[3-9][\d\s\-().]{8,14}/g,
    );
    if (matches) {
      for (const candidate of matches) {
        const normalized = normalizeBdPhone(candidate);
        if (normalized) return normalized;
      }
    }
  }
  return "";
}

export function WhatsappInbox({
  initialConversations,
  products,
  initialAiAutoReply,
  initialMediaItems = [],
  initialFacebookSettings = {
    messengerAiEnabled: true,
    fbCommentAutoReplyEnabled: true,
  },
  initialWarning = null,
}: WhatsappInboxProps) {
  const [conversations, setConversations] = useState(initialConversations);
  const [channelFilter, setChannelFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingList, setLoadingList] = useState(false);

  const [aiAutoReplyEnabled, setAiAutoReplyEnabled] = useState(
    initialAiAutoReply.enabled,
  );
  const [geminiConfigured, setGeminiConfigured] = useState(
    initialAiAutoReply.geminiConfigured,
  );
  const [whatsappSendConfigured, setWhatsappSendConfigured] = useState(
    initialAiAutoReply.whatsappSendConfigured,
  );
  const [lastDiagnostic, setLastDiagnostic] = useState<string | null>(
    initialAiAutoReply.lastDiagnostic,
  );
  const [togglingAi, setTogglingAi] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(
    initialConversations[0]?.id ?? null,
  );
  const [mobileShowThread, setMobileShowThread] = useState(false);

  const [activeConversation, setActiveConversation] =
    useState<InboxConversationSummary | null>(initialConversations[0] ?? null);
  const [messages, setMessages] = useState<InboxMessageItem[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [replyBody, setReplyBody] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderPrefill, setOrderPrefill] =
    useState<WhatsappOrderPrefill | null>(null);

  const [mediaItems, setMediaItems] =
    useState<MediaVaultItem[]>(initialMediaItems);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [sendingMediaId, setSendingMediaId] = useState<number | null>(null);

  const [messengerAiEnabled, setMessengerAiEnabled] = useState(
    initialFacebookSettings.messengerAiEnabled,
  );
  const [fbCommentAutoReplyEnabled, setFbCommentAutoReplyEnabled] = useState(
    initialFacebookSettings.fbCommentAutoReplyEnabled,
  );
  const [togglingFbKey, setTogglingFbKey] = useState<string | null>(null);
  const [fbCommentsModalOpen, setFbCommentsModalOpen] = useState(false);

  const fetchConversations = useCallback(
    async (
      nextStatus = statusFilter,
      nextSearch = searchQuery,
      nextChannel = channelFilter,
    ) => {
      setLoadingList(true);
      try {
        const sp = new URLSearchParams();
        if (nextStatus !== "all") sp.set("status", nextStatus);
        if (nextChannel !== "all") sp.set("channel", nextChannel);
        if (nextSearch.trim()) sp.set("q", nextSearch.trim());

        const res = await fetch(
          `/api/admin/whatsapp/conversations?${sp.toString()}`,
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          conversations?: InboxConversationSummary[];
        };
        if (data.conversations) {
          setConversations(data.conversations);
        }
      } finally {
        setLoadingList(false);
      }
    },
    [statusFilter, searchQuery, channelFilter],
  );

  const fetchConversationDetail = useCallback(async (convId: number) => {
    setLoadingMessages(true);
    setFeedbackError(null);
    try {
      const res = await fetch(`/api/admin/whatsapp/conversations/${convId}`);
      if (!res.ok) return;
      const data = (await res.json()) as InboxConversationDetail;
      setActiveConversation(data.conversation);
      setMessages(data.messages);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId !== null) {
      void fetchConversationDetail(selectedId);
    } else {
      setActiveConversation(null);
      setMessages([]);
    }
  }, [selectedId, fetchConversationDetail]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchConversations(statusFilter, searchQuery, channelFilter);
    }, 250);
    return () => clearTimeout(timer);
  }, [statusFilter, searchQuery, channelFilter, fetchConversations]);

  function handleSelectConversation(conv: InboxConversationSummary) {
    setSelectedId(conv.id);
    setMobileShowThread(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeConversation || !replyBody.trim()) return;

    setSendingReply(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const res = await fetch(
        `/api/admin/whatsapp/conversations/${activeConversation.id}/reply`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: replyBody.trim() }),
        },
      );

      const data = (await res.json()) as {
        ok?: boolean;
        message?: InboxMessageItem;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.message) {
        setFeedbackError(data.error ?? "Failed to send WhatsApp reply.");
        return;
      }

      setReplyBody("");
      setMessages((prev) => [...prev, data.message!]);
      await fetchConversations();
    } catch {
      setFeedbackError("Network error sending WhatsApp reply.");
    } finally {
      setSendingReply(false);
    }
  }

  async function handleQuickSendMedia(media: MediaVaultItem) {
    if (!activeConversation) return;

    setSendingMediaId(media.id);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const res = await fetch("/api/admin/whatsapp/send-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConversation.id,
          mediaId: media.id,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        message?: InboxMessageItem;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.message) {
        setFeedbackError(data.error ?? "Failed to send WhatsApp media.");
        return;
      }

      setMessages((prev) => [...prev, data.message!]);
      setFeedbackSuccess(`Sent "${media.title}" to customer.`);
      await fetchConversations();
    } catch {
      setFeedbackError("Network error sending WhatsApp media.");
    } finally {
      setSendingMediaId(null);
    }
  }

  async function handleStatusUpdate(nextStatus: WhatsappConversationStatus) {
    if (!activeConversation) return;
    setFeedbackError(null);
    try {
      const res = await fetch(
        `/api/admin/whatsapp/conversations/${activeConversation.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (!res.ok) return;
      await Promise.all([
        fetchConversationDetail(activeConversation.id),
        fetchConversations(),
      ]);
    } catch {
      setFeedbackError("Failed to update conversation status.");
    }
  }

  const applyAiSettingsPayload = useCallback(
    (data: Partial<AiAutoReplySettings>) => {
      if (typeof data.enabled === "boolean") {
        setAiAutoReplyEnabled(data.enabled);
      }
      if (typeof data.hasGeminiKey === "boolean") {
        setGeminiConfigured(data.hasGeminiKey);
      } else if (typeof data.geminiConfigured === "boolean") {
        setGeminiConfigured(data.geminiConfigured);
      }
      if (typeof data.whatsappSendConfigured === "boolean") {
        setWhatsappSendConfigured(data.whatsappSendConfigured);
      }
      if (data.lastStatus !== undefined) {
        setLastDiagnostic(data.lastStatus ?? null);
      } else if (data.lastDiagnostic !== undefined) {
        setLastDiagnostic(data.lastDiagnostic ?? null);
      }
    },
    [],
  );

  const fetchAiSettings = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/whatsapp/settings");
      if (!res.ok) return;
      const data = (await res.json()) as Partial<AiAutoReplySettings>;
      applyAiSettingsPayload(data);
    } catch {
      // ignore transient poll error
    }
  }, [applyAiSettingsPayload]);

  async function handleToggleAiAutoReply() {
    setTogglingAi(true);
    setFeedbackError(null);
    const nextEnabled = !aiAutoReplyEnabled;
    try {
      const res = await fetch("/api/admin/whatsapp/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = (await res.json()) as Partial<AiAutoReplySettings> & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedbackError(data.error ?? "Failed to update AI Auto-Reply setting.");
        return;
      }
      applyAiSettingsPayload(data);
    } catch {
      setFeedbackError("Network error updating AI Auto-Reply setting.");
    } finally {
      setTogglingAi(false);
    }
  }

  async function handleToggleFacebookSetting(
    field: "messengerAiEnabled" | "fbCommentAutoReplyEnabled",
  ) {
    setTogglingFbKey(field);
    setFeedbackError(null);
    const nextVal =
      field === "messengerAiEnabled"
        ? !messengerAiEnabled
        : !fbCommentAutoReplyEnabled;
    try {
      const res = await fetch("/api/admin/facebook/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: nextVal }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        messengerAiEnabled?: boolean;
        fbCommentAutoReplyEnabled?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedbackError(data.error ?? "Failed updating Facebook setting.");
        return;
      }
      if (typeof data.messengerAiEnabled === "boolean") {
        setMessengerAiEnabled(data.messengerAiEnabled);
      }
      if (typeof data.fbCommentAutoReplyEnabled === "boolean") {
        setFbCommentAutoReplyEnabled(data.fbCommentAutoReplyEnabled);
      }
    } catch {
      setFeedbackError("Network error updating Facebook setting.");
    } finally {
      setTogglingFbKey(null);
    }
  }

  function openCreateOrderFromChat() {
    if (!activeConversation) return;
    const isMessenger = activeConversation.channel === "messenger";
    const localPhone = isMessenger
      ? extractPhoneFromChatMessages(messages)
      : toDisplayPhone(activeConversation.wa_phone);
    setOrderPrefill({
      customerName: activeConversation.customer_name ?? "",
      phone: localPhone,
      fullAddress: "",
      ctwaClid: activeConversation.ctwa_clid ?? "",
      adId: activeConversation.ad_id ?? "",
      utmSource: isMessenger
        ? activeConversation.ad_id
          ? "meta_ctm"
          : "messenger"
        : activeConversation.ctwa_clid
          ? "meta_ctwa"
          : "whatsapp",
      utmMedium: isMessenger ? "messenger" : "whatsapp",
      note: activeConversation.headline
        ? `Ad: ${activeConversation.headline}`
        : "",
    });
    setOrderModalOpen(true);
  }

  async function handleOrderCreatedFromChat(
    orderNumber: string,
    orderId?: number,
  ) {
    if (activeConversation && orderId) {
      await fetch(
        `/api/admin/whatsapp/conversations/${activeConversation.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "ordered",
            auto_order_id: orderId,
          }),
        },
      ).catch(() => undefined);
    }

    setFeedbackSuccess(`Order ${orderNumber} created and linked to this chat.`);
    if (activeConversation) {
      await Promise.all([
        fetchConversationDetail(activeConversation.id),
        fetchConversations(),
      ]);
    } else {
      await fetchConversations();
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Header */}
      {initialWarning && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
          {initialWarning}
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-[#DCE8EE] bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-extrabold text-[#10334B] sm:text-xl">
            <MessageSquare className="h-5 w-5 text-[#138B89]" />
            <span>Omnichannel Live Chat Inbox</span>
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            WhatsApp Cloud API, Facebook Messenger DM, and Page Comment leads with 4-step consultative sales AI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleAiAutoReply()}
            disabled={togglingAi}
            aria-pressed={aiAutoReplyEnabled}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-60 ${
              aiAutoReplyEnabled
                ? "bg-[#138B89] text-white shadow-xs hover:bg-[#0E6E6C]"
                : "border border-[#D4E2EA] bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Bot className="h-4 w-4" />
            <span>WhatsApp AI: {aiAutoReplyEnabled ? "ON" : "OFF"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleFacebookSetting("messengerAiEnabled")}
            disabled={togglingFbKey !== null}
            aria-pressed={messengerAiEnabled}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-60 ${
              messengerAiEnabled
                ? "bg-blue-600 text-white shadow-xs hover:bg-blue-700"
                : "border border-[#D4E2EA] bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <MessageCircle className="h-4 w-4" />
            <span>Messenger AI: {messengerAiEnabled ? "ON" : "OFF"}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              void handleToggleFacebookSetting("fbCommentAutoReplyEnabled")
            }
            disabled={togglingFbKey !== null}
            aria-pressed={fbCommentAutoReplyEnabled}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-60 ${
              fbCommentAutoReplyEnabled
                ? "bg-indigo-600 text-white shadow-xs hover:bg-indigo-700"
                : "border border-[#D4E2EA] bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <MessagesSquare className="h-4 w-4" />
            <span>
              FB Comment Reply: {fbCommentAutoReplyEnabled ? "ON" : "OFF"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFbCommentsModalOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#D4E2EA] bg-white px-3.5 py-2 text-xs font-bold text-[#10334B] transition hover:bg-[#F3F8FA]"
          >
            <MessageCircle className="h-4 w-4 text-blue-600" />
            <span>FB Comments</span>
          </button>

          <span
            className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ring-1 ${
              geminiConfigured
                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : "bg-amber-50 text-amber-800 ring-amber-200"
            }`}
          >
            GEMINI_API_KEY: {geminiConfigured ? "Loaded" : "Missing"}
          </span>

          {!whatsappSendConfigured && (
            <span className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
              WhatsApp Send Token Missing
            </span>
          )}

          {lastDiagnostic && (
            <span
              title={lastDiagnostic}
              className={`max-w-[260px] truncate rounded-lg px-2.5 py-1.5 text-[11px] font-medium ring-1 ${
                lastDiagnostic.startsWith("OK") ||
                lastDiagnostic.startsWith("Last reply OK")
                  ? "bg-sky-50 text-sky-800 ring-sky-200"
                  : "bg-rose-50 text-rose-700 ring-rose-200"
              }`}
            >
              {lastDiagnostic}
            </span>
          )}

          <button
            type="button"
            onClick={() => setMediaModalOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#D4E2EA] bg-white px-3.5 py-2 text-xs font-bold text-[#10334B] transition hover:bg-[#F3F8FA]"
          >
            <FolderOpen className="h-4 w-4 text-[#138B89]" />
            <span>Media Library ({mediaItems.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void fetchConversations();
              void fetchAiSettings();
              if (selectedId !== null) {
                void fetchConversationDetail(selectedId);
              }
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#D4E2EA] bg-white px-4 py-2 text-xs font-bold text-[#10334B] transition hover:bg-[#F3F8FA]"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingList || loadingMessages ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Main Responsive Split Container */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[340px_1fr]">
        {/* Conversations List Panel */}
        <section
          className={`${mobileShowThread ? "hidden md:flex" : "flex"} flex-col overflow-hidden rounded-2xl border border-[#DCE8EE] bg-white shadow-xs`}
        >
          <div className="space-y-2.5 border-b border-[#E5EFF4] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, phone, ad ID..."
                className="w-full rounded-xl border border-[#D4E2EA] py-2 pl-9 pr-3 text-base text-[#102A3D] outline-none focus:border-[#138B89] focus:ring-2 focus:ring-[#138B89]/20 md:text-sm"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {CHANNEL_FILTERS.map((tab) => {
                const active = channelFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setChannelFilter(tab.value)}
                    className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                      active
                        ? tab.value === "messenger"
                          ? "bg-blue-600 text-white"
                          : tab.value === "whatsapp"
                            ? "bg-emerald-600 text-white"
                            : "bg-[#138B89] text-white"
                        : "bg-[#F3F8FA] text-slate-600 hover:bg-[#E5EFF4]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {STATUS_FILTERS.map((tab) => {
                const active = statusFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setStatusFilter(tab.value)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                      active
                        ? "bg-[#10334B] text-white"
                        : "bg-[#F3F8FA] text-slate-600 hover:bg-[#E5EFF4]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-h-[65dvh] divide-y divide-[#EFF5F8] overflow-y-auto md:max-h-[600px]">
            {conversations.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">
                No WhatsApp conversations found yet. Inbound Meta webhook messages will appear here.
              </div>
            ) : (
              conversations.map((conv) => {
                const isSelected = conv.id === selectedId;
                const isMessenger = conv.channel === "messenger";
                const displayPhone = toDisplayPhone(
                  conv.wa_phone,
                  conv.channel,
                  conv.external_user_id,
                );
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv)}
                    className={`w-full p-3.5 text-left transition hover:bg-[#F7FBFC] ${
                      isSelected ? "bg-[#EDF6F8] ring-inset ring-2 ring-[#138B89]/30" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-extrabold text-[#10334B]">
                          {conv.customer_name || displayPhone}
                        </div>
                        <div className="text-xs font-medium text-slate-500">
                          {displayPhone}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {formatChatTime(conv.last_message_at)}
                      </span>
                    </div>

                    <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">
                      {conv.last_message_direction === "outbound" ? "You: " : ""}
                      {conv.last_message_body || "No messages yet"}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${
                          isMessenger
                            ? "bg-blue-50 text-blue-700 ring-blue-200"
                            : "bg-emerald-50 text-emerald-700 ring-emerald-200"
                        }`}
                      >
                        {isMessenger ? "Messenger" : "WhatsApp"}
                      </span>

                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ${CONVERSATION_STATUS_BADGE[conv.status]}`}
                      >
                        {conv.status}
                      </span>

                      {conv.ctwa_clid && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-[#0F766E] ring-1 ring-teal-200">
                          <Megaphone className="h-3 w-3" />
                          <span>Ad Click Tracked (ctwa_clid)</span>
                        </span>
                      )}

                      {conv.auto_order_number && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                          <ShoppingBag className="h-3 w-3" />
                          <span>{conv.auto_order_number}</span>
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Conversation Thread Panel */}
        <section
          className={`${mobileShowThread ? "flex" : "hidden md:flex"} flex-col overflow-hidden rounded-2xl border border-[#DCE8EE] bg-white shadow-xs`}
        >
          {!activeConversation ? (
            <div className="flex min-h-[360px] flex-col items-center justify-center p-8 text-center text-slate-500">
              <MessageSquare className="mb-2 h-9 w-9 text-[#138B89]/60" />
              <p className="text-sm font-semibold text-[#10334B]">
                Select a conversation to inspect messages and create orders
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="space-y-3 border-b border-[#E5EFF4] bg-[#F8FBFD] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => setMobileShowThread(false)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#D4E2EA] bg-white px-2.5 text-xs font-bold text-[#10334B] md:hidden"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      <span>Back</span>
                    </button>

                    <div>
                      <h2 className="flex flex-wrap items-center gap-2 text-base font-extrabold text-[#10334B]">
                        <span>
                          {activeConversation.customer_name ||
                            toDisplayPhone(
                              activeConversation.wa_phone,
                              activeConversation.channel,
                              activeConversation.external_user_id,
                            )}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${
                            activeConversation.channel === "messenger"
                              ? "bg-blue-50 text-blue-700 ring-blue-200"
                              : "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          }`}
                        >
                          {activeConversation.channel === "messenger"
                            ? "Messenger"
                            : "WhatsApp"}
                        </span>
                      </h2>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        {activeConversation.channel === "messenger" ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-blue-700">
                            <MessageCircle className="h-3.5 w-3.5" />
                            <span>
                              {toDisplayPhone(
                                activeConversation.wa_phone,
                                activeConversation.channel,
                                activeConversation.external_user_id,
                              )}
                            </span>
                          </span>
                        ) : (
                          <a
                            href={`tel:${toDisplayPhone(activeConversation.wa_phone)}`}
                            className="inline-flex items-center gap-1 font-semibold text-[#138B89] hover:underline"
                          >
                            <Phone className="h-3.5 w-3.5" />
                            <span>{toDisplayPhone(activeConversation.wa_phone)}</span>
                          </a>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ring-1 ${CONVERSATION_STATUS_BADGE[activeConversation.status]}`}
                        >
                          {activeConversation.status}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={openCreateOrderFromChat}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#138B89] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#0E6E6C]"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Create Order from Chat</span>
                    </button>

                    {activeConversation.status !== "closed" ? (
                      <button
                        type="button"
                        onClick={() => void handleStatusUpdate("closed")}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Close Chat
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleStatusUpdate("open")}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#D4E2EA] bg-white px-3 py-2 text-xs font-semibold text-[#10334B] hover:bg-slate-50"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>

                {/* Attribution & Linked Order Banners */}
                <div className="flex flex-wrap items-center gap-2">
                  {activeConversation.ctwa_clid && (
                    <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-teal-50 px-3 py-1.5 text-xs font-semibold text-[#0F766E] ring-1 ring-teal-200">
                      <Megaphone className="h-3.5 w-3.5 shrink-0" />
                      <span>Ad Click Tracked (`ctwa_clid`)</span>
                      {activeConversation.ad_id && (
                        <span className="text-[11px] text-teal-800/80">
                          · Ad ID: {activeConversation.ad_id}
                        </span>
                      )}
                      {activeConversation.headline && (
                        <span className="text-[11px] text-teal-800/80">
                          · {activeConversation.headline}
                        </span>
                      )}
                    </div>
                  )}

                  {activeConversation.auto_order_number && (
                    <Link
                      href={`/admin?q=${encodeURIComponent(activeConversation.auto_order_number)}`}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>
                        Linked Order: {activeConversation.auto_order_number}
                      </span>
                    </Link>
                  )}

                  {activeConversation.human_takeover_active && (
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>
                        {activeConversation.status === "closed"
                          ? "Chat Closed · AI Paused"
                          : "Human Takeover Active · AI Paused 30m"}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Messages Feed */}
              <div className="flex-1 space-y-3 overflow-y-auto bg-[#F4F8FA] p-4 max-h-[50dvh] md:max-h-[420px]">
                {messages.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No messages recorded in this thread yet.
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isOutbound = msg.direction === "outbound";
                    const isAiReply = isOutbound && msg.sender_type === "ai";
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isOutbound ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap shadow-2xs sm:max-w-[75%] ${
                            isAiReply
                              ? "rounded-br-xs bg-[#138B89] text-white"
                              : isOutbound
                                ? "rounded-br-xs bg-[#10334B] text-white"
                                : "rounded-bl-xs border border-[#DCE8EE] bg-white text-[#102A3D]"
                          }`}
                        >
                          {msg.body}
                        </div>
                        <span className="mt-1 px-1 text-[10px] text-slate-400">
                          {isAiReply
                            ? "AI Assistant"
                            : isOutbound
                              ? "Admin"
                              : "Customer"}{" "}
                          · {formatChatTime(msg.created_at)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Feedback & Reply Composer */}
              <form
                onSubmit={handleSendReply}
                className="space-y-2 border-t border-[#E5EFF4] bg-white p-3.5"
              >
                {feedbackError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                    {feedbackError}
                  </div>
                )}

                {feedbackSuccess && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                    {feedbackSuccess}
                  </div>
                )}

                {mediaItems.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    {mediaItems.map((media) => {
                      const isSending = sendingMediaId === media.id;
                      return (
                        <button
                          key={media.id}
                          type="button"
                          disabled={sendingMediaId !== null || sendingReply}
                          onClick={() => void handleQuickSendMedia(media)}
                          title={`1-click send ${media.media_type}: ${media.title}`}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#B7D0DC] bg-[#F3F8FA] px-3 py-1 text-xs font-bold text-[#10334B] transition hover:border-[#138B89] hover:bg-[#E6F4F3] disabled:opacity-50"
                        >
                          {media.media_type === "video" ? (
                            <Film className="h-3.5 w-3.5 text-[#138B89]" />
                          ) : (
                            <ImageIcon className="h-3.5 w-3.5 text-[#138B89]" />
                          )}
                          <span>
                            {isSending ? "Sending..." : media.title}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <textarea
                    rows={2}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Type a WhatsApp reply..."
                    className="w-full resize-none rounded-xl border border-[#D4E2EA] px-3 py-2.5 text-base text-[#102A3D] outline-none focus:border-[#138B89] focus:ring-2 focus:ring-[#138B89]/20"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || !replyBody.trim()}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#10334B] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#184768] disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    <span>{sendingReply ? "Sending..." : "Send"}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>

      <WhatsappOrderModal
        open={orderModalOpen}
        products={products}
        prefill={orderPrefill}
        onClose={() => setOrderModalOpen(false)}
        onCreated={handleOrderCreatedFromChat}
      />

      <WhatsappMediaModal
        open={mediaModalOpen}
        items={mediaItems}
        onClose={() => setMediaModalOpen(false)}
        onUpdated={(nextItems) => setMediaItems(nextItems)}
      />

      <FbCommentsModal
        open={fbCommentsModalOpen}
        onClose={() => setFbCommentsModalOpen(false)}
      />
    </div>
  );
}
