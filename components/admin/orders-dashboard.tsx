"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  MessageCircle,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCw,
  Search,
  ShoppingBag,
  TrendingUp,
  UserCheck,
  X,
} from "lucide-react";
import {
  ORDER_SOURCE_VALUES,
  ORDER_STATUS_VALUES,
  type OrderSource,
  type OrderStatus,
} from "@/db/schema";
import type {
  AdminOrderListItem,
  DateRangeFilter,
  OrderKpiSummary,
  OrderReportingSummary,
  OrderSourceFilter,
} from "@/lib/admin-orders";
import {
  formatBdtEnglish,
  formatDhakaDateTime,
  formatRegionLine,
} from "@/lib/format";
import { CourierInvoiceContent } from "@/components/admin/invoice-slip";
import { OrdersReportingPanels } from "@/components/admin/orders-reporting-panels";
import {
  MetaStatusBadge,
  ORDER_STATUS_META,
  OrderSourceBadge,
  OrderStatusBadge,
} from "@/components/admin/status-badge";
import {
  type AdminProductOption,
  WhatsappOrderModal,
} from "@/components/admin/whatsapp-order-modal";

interface OrdersDashboardProps {
  initialOrders: AdminOrderListItem[];
  initialSummary: OrderKpiSummary;
  initialReporting: OrderReportingSummary;
  products: AdminProductOption[];
}

interface OrderHistoryEntry {
  id: number;
  old_status: string;
  new_status: string;
  changed_by_admin_id: number | null;
  changed_by_name: string | null;
  note: string | null;
  created_at: string;
}

interface OrderDetailResponse {
  order: AdminOrderListItem & {
    fbp?: string | null;
    fbc?: string | null;
    client_ip?: string | null;
  };
  history: OrderHistoryEntry[];
  metaOutbox: {
    id: number;
    event_name: string;
    event_id: string;
    status: string;
    attempts: number;
    last_error: string | null;
    created_at: string;
    sent_at: string | null;
  } | null;
}

const DATE_RANGES: Array<{ value: DateRangeFilter; label: string }> = [
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "all", label: "All Time" },
];

const SOURCE_LABELS: Record<OrderSource, string> = {
  website: "Website",
  whatsapp: "WhatsApp",
  manual: "Manual",
};

export function OrdersDashboard({
  initialOrders,
  initialSummary,
  initialReporting,
  products,
}: OrdersDashboardProps) {
  const [orders, setOrders] = useState<AdminOrderListItem[]>(initialOrders);
  const [summary, setSummary] = useState<OrderKpiSummary>(initialSummary);
  const [reporting, setReporting] =
    useState<OrderReportingSummary>(initialReporting);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<OrderSourceFilter>("all");
  const [rangeFilter, setRangeFilter] = useState<DateRangeFilter>("all");
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(
    null,
  );

  // Order detail drawer state
  const [detailOrder, setDetailOrder] = useState<OrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerStatus, setDrawerStatus] = useState<OrderStatus>("placed");
  const [drawerNote, setDrawerNote] = useState("");
  const [retryingMeta, setRetryingMeta] = useState(false);

  // Print slip state
  const [printOrder, setPrintOrder] = useState<AdminOrderListItem | null>(null);
  const [liveAlertEnabled, setLiveAlertEnabled] = useState(true);
  const isFirstRender = useRef(true);
  const highestOrderIdRef = useRef<number>(
    initialOrders.reduce((max, item) => (item.id > max ? item.id : max), 0),
  );
  const audioCtxRef = useRef<AudioContext | null>(null);

  const getOrCreateAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null;
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === "suspended") {
        void audioCtxRef.current.resume().catch(() => undefined);
      }
      return audioCtxRef.current;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return null;
    audioCtxRef.current = new Ctx();
    return audioCtxRef.current;
  }, []);

  const playOrderChime = useCallback(() => {
    try {
      const ctx = getOrCreateAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const notes = [
        { freq: 880, start: 0, duration: 0.14 },
        { freq: 1174.66, start: 0.14, duration: 0.24 },
      ];

      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(note.freq, now + note.start);
        gain.gain.setValueAtTime(0.0001, now + note.start);
        gain.gain.exponentialRampToValueAtTime(0.18, now + note.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + note.start + note.duration,
        );
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + note.start);
        osc.stop(now + note.start + note.duration + 0.02);
      }
    } catch {
      // Ignore audio autoplay errors before user gesture
    }
  }, [getOrCreateAudioContext]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("ayat_live_alert_enabled");
      if (stored === "false") {
        setLiveAlertEnabled(false);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  function handleToggleLiveAlert() {
    const next = !liveAlertEnabled;
    setLiveAlertEnabled(next);
    try {
      window.localStorage.setItem("ayat_live_alert_enabled", String(next));
    } catch {
      // Ignore storage access errors
    }
    if (next) {
      getOrCreateAudioContext();
      if (
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "default"
      ) {
        void Notification.requestPermission().catch(() => undefined);
      }
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((current) => (current?.text === text ? null : current));
    }, 4000);
  }, []);

  const fetchOrders = useCallback(
    async (opts?: {
      q?: string;
      status?: OrderStatus | "all";
      source?: OrderSourceFilter;
      range?: DateRangeFilter;
      isPoll?: boolean;
    }) => {
      const q = opts?.q ?? debouncedQuery;
      const status = opts?.status ?? statusFilter;
      const source = opts?.source ?? sourceFilter;
      const range = opts?.range ?? rangeFilter;

      if (!opts?.isPoll) {
        setLoading(true);
      }
      try {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        if (status !== "all") params.set("status", status);
        if (source !== "all") params.set("source", source);
        params.set("range", range);

        const res = await fetch(`/api/admin/orders?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Failed to fetch orders");
        }
        const data = (await res.json()) as {
          orders: AdminOrderListItem[];
          summary: OrderKpiSummary;
          reporting: OrderReportingSummary;
        };

        const batchMaxId = data.orders.reduce(
          (max, item) => (item.id > max ? item.id : max),
          0,
        );

        if (opts?.isPoll && batchMaxId > highestOrderIdRef.current) {
          const newest = data.orders.find(
            (item) => item.id > highestOrderIdRef.current,
          );
          highestOrderIdRef.current = batchMaxId;

          if (newest) {
            playOrderChime();
            showToast(
              "ok",
              `New order ${newest.order_number} from ${newest.customer_name}!`,
            );
            if (
              typeof window !== "undefined" &&
              "Notification" in window &&
              Notification.permission === "granted"
            ) {
              try {
                new Notification(`New Order: ${newest.order_number}`, {
                  body: `${newest.customer_name} · ${newest.phone} · ${formatBdtEnglish(newest.total_amount)}`,
                });
              } catch {
                // Ignore browser notification errors
              }
            }
          }
        } else if (batchMaxId > highestOrderIdRef.current) {
          highestOrderIdRef.current = batchMaxId;
        }

        setOrders(data.orders);
        setSummary(data.summary);
        setReporting(data.reporting);
      } catch {
        if (!opts?.isPoll) {
          showToast("err", "Failed to refresh orders list.");
        }
      } finally {
        if (!opts?.isPoll) {
          setLoading(false);
        }
      }
    },
    [debouncedQuery, playOrderChime, rangeFilter, showToast, sourceFilter, statusFilter],
  );

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    void fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    if (!liveAlertEnabled) return;
    const interval = setInterval(() => {
      void fetchOrders({ isPoll: true });
    }, 20_000);
    return () => clearInterval(interval);
  }, [fetchOrders, liveAlertEnabled]);

  async function openOrderDetail(orderId: number) {
    setDetailLoading(true);
    setDetailOrder(null);
    setDrawerNote("");
    try {
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load order details");
      const data = (await res.json()) as OrderDetailResponse;
      setDetailOrder(data);
      setDrawerStatus(data.order.status);
    } catch {
      showToast("err", "Could not load order details.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleStatusChange(
    orderId: number,
    newStatus: OrderStatus,
    note?: string,
  ) {
    setUpdatingId(orderId);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus, note }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "Update failed");
      }

      showToast("ok", `Order status updated to ${ORDER_STATUS_META[newStatus].label}.`);
      await fetchOrders();
      if (detailOrder && detailOrder.order.id === orderId) {
        await openOrderDetail(orderId);
      }
    } catch (error) {
      showToast(
        "err",
        error instanceof Error ? error.message : "Failed to update order status.",
      );
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleRetryMeta(orderId: number) {
    setRetryingMeta(true);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/retry-meta`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: string;
        last_error?: string | null;
      };
      if (data.ok) {
        showToast("ok", "Meta CAPI Purchase event sent successfully.");
      } else {
        showToast(
          "err",
          data.last_error || "Meta CAPI retry did not succeed.",
        );
      }
      await Promise.all([fetchOrders(), openOrderDetail(orderId)]);
    } catch {
      showToast("err", "Failed to retry Meta CAPI event.");
    } finally {
      setRetryingMeta(false);
    }
  }

  function handlePrintSlip(order: AdminOrderListItem) {
    setPrintOrder(order);
    setTimeout(() => {
      window.print();
    }, 150);
  }

  const csvExportHref = (() => {
    const params = new URLSearchParams();
    if (debouncedQuery) params.set("q", debouncedQuery);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (sourceFilter !== "all") params.set("source", sourceFilter);
    params.set("range", rangeFilter);
    return `/api/admin/orders/export?${params.toString()}`;
  })();

  return (
    <>
      <div className="no-print space-y-6">
        {toast && (
          <div
            role="status"
            className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold shadow-lg ${
              toast.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {toast.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        {/* Header & Export Actions */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[#10334B]">
              Orders Overview
            </h1>
            <p className="text-sm text-slate-600">
              Manage COD orders, courier slips, and Meta CAPI tracking across Bangladesh.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center md:gap-2.5">
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#10334B] px-3 py-2 text-xs font-bold text-[#F5B735] shadow-sm transition hover:bg-[#164463] sm:px-4 sm:text-sm"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <MessageCircle className="hidden h-4 w-4 shrink-0 sm:inline" />
              <span className="truncate">WhatsApp Order</span>
            </button>
            <button
              type="button"
              onClick={handleToggleLiveAlert}
              aria-pressed={liveAlertEnabled}
              title="Poll every 20 seconds with chime and browser notification for new orders"
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold shadow-xs transition sm:px-3.5 ${
                liveAlertEnabled
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {liveAlertEnabled ? (
                <>
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span>Live Alert: ON</span>
                </>
              ) : (
                <>
                  <BellOff className="h-3.5 w-3.5 shrink-0" />
                  <span>Live Alert: OFF</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void fetchOrders()}
              disabled={loading}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#CBE0EB] bg-white px-3 py-2 text-xs font-semibold text-[#10334B] shadow-xs transition hover:bg-[#EAF4F8] disabled:opacity-60 sm:px-3.5 sm:text-sm"
            >
              <RefreshCw className={`h-4 w-4 shrink-0 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <a
              href={csvExportHref}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#138B89] px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#0F716F] sm:px-4 sm:text-sm"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span className="truncate">Export CSV</span>
            </a>
          </div>
        </div>

        {/* KPI Summary Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#D7E6EE] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Orders
              </span>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F4F4] text-[#138B89]">
                <ShoppingBag className="h-5 w-5" />
              </span>
            </div>
            <div className="mt-2 text-3xl font-extrabold text-[#10334B]">
              {summary.totalOrders.toLocaleString("en-US")}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Within selected date & search filter
            </p>
          </div>

          <div className="rounded-2xl border border-[#D7E6EE] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Placed Order Value
              </span>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF6DF] text-[#B87D0B]">
                <Clock className="h-5 w-5" />
              </span>
            </div>
            <div className="mt-2 text-3xl font-extrabold text-[#10334B]">
              {formatBdtEnglish(summary.totalPlacedValue)}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Gross COD value across filtered orders
            </p>
          </div>

          <div className="rounded-2xl border border-[#D7E6EE] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Delivered Sales Value
              </span>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <TrendingUp className="h-5 w-5" />
              </span>
            </div>
            <div className="mt-2 text-3xl font-extrabold text-emerald-700">
              {formatBdtEnglish(summary.totalDeliveredValue)}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Confirmed revenue from delivered parcels
            </p>
          </div>
        </div>

        {/* Expanded Reporting Panels */}
        <OrdersReportingPanels reporting={reporting} />

        {/* Source Filter Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 whitespace-nowrap md:flex-wrap md:overflow-visible md:pb-0">
          <span className="shrink-0 text-xs font-extrabold uppercase tracking-wider text-slate-500">
            Source:
          </span>
          <button
            type="button"
            onClick={() => setSourceFilter("all")}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              sourceFilter === "all"
                ? "border-[#10334B] bg-[#10334B] text-white"
                : "border-[#D7E6EE] bg-white text-[#10334B] hover:bg-[#EAF4F8]"
            }`}
          >
            <span>All Sources</span>
            <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[11px]">
              {summary.totalOrders}
            </span>
          </button>
          {ORDER_SOURCE_VALUES.map((src) => {
            const active = sourceFilter === src;
            const count = summary.sourceCounts[src] ?? 0;
            return (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  active
                    ? "border-[#138B89] bg-[#138B89] text-white"
                    : "border-[#D7E6EE] bg-white text-[#10334B] hover:bg-[#EAF4F8]"
                }`}
              >
                <span>{SOURCE_LABELS[src]}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                    active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Clickable Status Counters */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 whitespace-nowrap md:flex-wrap md:overflow-visible md:pb-0">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold transition ${
              statusFilter === "all"
                ? "border-[#10334B] bg-[#10334B] text-white shadow-xs"
                : "border-[#D7E6EE] bg-white text-[#10334B] hover:bg-[#EAF4F8]"
            }`}
          >
            <span>All</span>
            <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[11px]">
              {summary.totalOrders}
            </span>
          </button>

          {ORDER_STATUS_VALUES.map((st) => {
            const meta = ORDER_STATUS_META[st];
            const active = statusFilter === st;
            const count = summary.statusCounts[st] ?? 0;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold transition ${
                  active
                    ? "border-[#138B89] bg-[#138B89] text-white shadow-xs"
                    : "border-[#D7E6EE] bg-white text-[#10334B] hover:bg-[#EAF4F8]"
                }`}
              >
                <span>{meta.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                    active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search & Date Range Bar */}
        <div className="flex flex-col gap-3 rounded-2xl border border-[#D7E6EE] bg-white p-4 shadow-xs md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search Order #, Phone, or Name..."
              className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] py-2.5 pl-10 pr-9 text-base text-[#10334B] outline-none transition focus:border-[#138B89] focus:bg-white focus:ring-2 focus:ring-[#138B89]/20 md:text-sm"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {DATE_RANGES.map((dr) => (
              <button
                key={dr.value}
                type="button"
                onClick={() => setRangeFilter(dr.value)}
                className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                  rangeFilter === dr.value
                    ? "bg-[#10334B] text-[#F5B735]"
                    : "bg-[#F3F8FA] text-slate-600 hover:bg-[#E2EFF5] hover:text-[#10334B]"
                }`}
              >
                {dr.label}
              </button>
            ))}
          </div>
        </div>

        {/* Orders List: Mobile Cards + Desktop Table */}
        <div className="overflow-hidden rounded-2xl border border-[#D7E6EE] bg-white shadow-xs">
          {orders.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <ShoppingBag className="mx-auto h-10 w-10 text-slate-300" />
              <h3 className="mt-3 text-base font-bold text-[#10334B]">
                No orders found
              </h3>
              <p className="mt-1 text-sm text-slate-500">
                Try clearing your search or selecting a different date/status filter.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Order Cards */}
              <div className="divide-y divide-slate-200 md:hidden">
                {orders.map((order) => {
                  const region = formatRegionLine(order.upazila, order.district);
                  return (
                    <div key={order.id} className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openOrderDetail(order.id)}
                              className="text-base font-extrabold text-[#10334B] hover:text-[#138B89] hover:underline"
                            >
                              {order.order_number}
                            </button>
                            <OrderSourceBadge source={order.order_source} />
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {formatDhakaDateTime(order.created_at)}
                          </div>
                        </div>
                        <MetaStatusBadge status={order.meta_status} />
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F3F8FA] p-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[#10334B]">
                              {order.customer_name}
                            </span>
                            {order.phone_order_count > 1 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF6DF] px-2 py-0.5 text-[10px] font-extrabold text-[#9A6700]">
                                <UserCheck className="h-3 w-3" />
                                Repeat ({order.phone_order_count}x)
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs leading-relaxed text-slate-600">
                            {order.full_address}
                            {region ? ` · ${region}` : ""}
                          </div>
                        </div>

                        <a
                          href={`tel:${order.phone}`}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#138B89] px-3 py-2 text-xs font-bold text-white shadow-xs active:scale-[0.98]"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>{order.phone}</span>
                        </a>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-sm">
                        <div className="min-w-0 truncate font-semibold text-[#10334B]">
                          {order.product_name} × {order.quantity}
                        </div>
                        <div className="shrink-0 text-base font-extrabold text-[#10334B]">
                          {formatBdtEnglish(order.total_amount)}
                        </div>
                      </div>

                      <div>
                        <select
                          aria-label={`Change status for ${order.order_number}`}
                          value={order.status}
                          disabled={updatingId === order.id}
                          onChange={(e) =>
                            void handleStatusChange(
                              order.id,
                              e.target.value as OrderStatus,
                            )
                          }
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-bold text-[#10334B] outline-none transition focus:border-[#138B89] disabled:opacity-50"
                        >
                          {ORDER_STATUS_VALUES.map((st) => (
                            <option key={st} value={st}>
                              {ORDER_STATUS_META[st].label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => void openOrderDetail(order.id)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-[#10334B] transition hover:bg-[#EAF4F8]"
                        >
                          <Eye className="h-4 w-4" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintSlip(order)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#10334B] px-3 py-2 text-sm font-bold text-white transition hover:bg-[#138B89]"
                        >
                          <Printer className="h-4 w-4" />
                          <span>Slip</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#D7E6EE] bg-[#F3F8FA] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">COD Total</th>
                    <th className="px-4 py-3">Meta CAPI</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.map((order) => (
                    <tr
                      key={order.id}
                      className="transition hover:bg-[#F8FBFD]"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 align-top">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openOrderDetail(order.id)}
                            className="font-extrabold text-[#10334B] hover:text-[#138B89] hover:underline"
                          >
                            {order.order_number}
                          </button>
                          <OrderSourceBadge source={order.order_source} />
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {formatDhakaDateTime(order.created_at)}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[#10334B]">
                            {order.customer_name}
                          </span>
                          {order.phone_order_count > 1 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF6DF] px-2 py-0.5 text-[10px] font-extrabold text-[#9A6700]">
                              <UserCheck className="h-3 w-3" />
                              Repeat ({order.phone_order_count}x)
                            </span>
                          )}
                        </div>
                        <a
                          href={`tel:${order.phone}`}
                          className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-[#138B89] hover:underline"
                        >
                          <Phone className="h-3 w-3" />
                          {order.phone}
                        </a>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        {formatRegionLine(order.upazila, order.district) ? (
                          <>
                            <div className="text-xs font-semibold text-[#10334B]">
                              {formatRegionLine(order.upazila, order.district)}
                            </div>
                            <div className="mt-0.5 max-w-[210px] truncate text-xs text-slate-500">
                              {order.full_address}
                            </div>
                          </>
                        ) : (
                          <div className="max-w-[230px] text-xs leading-relaxed text-[#10334B]">
                            {order.full_address}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="max-w-[190px] truncate text-xs font-semibold text-[#10334B]">
                          {order.product_name}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          Qty: <span className="font-bold">{order.quantity}</span>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 align-top">
                        <div className="font-extrabold text-[#10334B]">
                          {formatBdtEnglish(order.total_amount)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {order.delivery_charge <= 0
                            ? "Free Delivery"
                            : `+${formatBdtEnglish(order.delivery_charge)} del.`}
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 align-top">
                        <MetaStatusBadge status={order.meta_status} />
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 align-top">
                        <select
                          aria-label={`Change status for ${order.order_number}`}
                          value={order.status}
                          disabled={updatingId === order.id}
                          onChange={(e) =>
                            void handleStatusChange(
                              order.id,
                              e.target.value as OrderStatus,
                            )
                          }
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-[#10334B] outline-none transition focus:border-[#138B89] disabled:opacity-50"
                        >
                          {ORDER_STATUS_VALUES.map((st) => (
                            <option key={st} value={st}>
                              {ORDER_STATUS_META[st].label}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openOrderDetail(order.id)}
                            title="View order details"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#10334B] transition hover:bg-[#EAF4F8]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>View</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintSlip(order)}
                            title="Print COD Courier Invoice"
                            className="inline-flex items-center gap-1 rounded-lg bg-[#10334B] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#138B89]"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>Slip</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>

        {/* Order Detail Modal / Drawer */}
        {(detailLoading || detailOrder) && (
          <div className="fixed inset-0 z-40 flex items-center justify-end bg-[#10334B]/40 backdrop-blur-xs">
            <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 bg-[#10334B] px-5 py-4 text-white">
                <div>
                  <h2 className="text-lg font-extrabold">
                    {detailOrder
                      ? `Order ${detailOrder.order.order_number}`
                      : "Loading Order..."}
                  </h2>
                  {detailOrder && (
                    <p className="text-xs text-[#B8D4E3]">
                      Placed on {formatDhakaDateTime(detailOrder.order.created_at)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDetailOrder(null)}
                  aria-label="Close drawer"
                  className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {detailLoading || !detailOrder ? (
                <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500">
                  Loading order details...
                </div>
              ) : (
                <div className="flex-1 space-y-5 overflow-y-auto p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#F3F8FA] p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <OrderSourceBadge source={detailOrder.order.order_source} />
                      <OrderStatusBadge status={detailOrder.order.status} />
                      <MetaStatusBadge
                        status={
                          detailOrder.metaOutbox?.status ??
                          (detailOrder.order.status === "cancelled"
                            ? "skipped"
                            : "pending")
                        }
                      />
                      {detailOrder.order.phone_order_count > 1 && (
                        <span className="rounded-full bg-[#FFF6DF] px-2.5 py-0.5 text-xs font-bold text-[#9A6700]">
                          Repeat Customer ({detailOrder.order.phone_order_count} orders)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePrintSlip(detailOrder.order)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#10334B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#138B89]"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Print COD Slip</span>
                    </button>
                  </div>

                  {/* Customer & Address */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Customer & Delivery Address
                    </h3>
                    <div className="mt-2 space-y-1 text-sm">
                      <div className="font-bold text-[#10334B]">
                        {detailOrder.order.customer_name}
                      </div>
                      <div>
                        <a
                          href={`tel:${detailOrder.order.phone}`}
                          className="font-semibold text-[#138B89] hover:underline"
                        >
                          {detailOrder.order.phone}
                        </a>
                      </div>
                      <div className="text-slate-700">
                        {detailOrder.order.full_address}
                      </div>
                      {formatRegionLine(
                        detailOrder.order.upazila,
                        detailOrder.order.district,
                      ) && (
                        <div className="font-semibold text-[#10334B]">
                          {formatRegionLine(
                            detailOrder.order.upazila,
                            detailOrder.order.district,
                          )}
                        </div>
                      )}
                      {detailOrder.order.note && (
                        <div className="mt-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
                          <span className="font-bold">Note:</span>{" "}
                          {detailOrder.order.note}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Pricing Breakdown */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Order Items & COD Amount
                    </h3>
                    <div className="mt-2 space-y-1.5 text-sm">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#10334B]">
                          {detailOrder.order.product_name} (×{detailOrder.order.quantity})
                        </span>
                        <span className="font-bold">
                          {formatBdtEnglish(
                            detailOrder.order.unit_price * detailOrder.order.quantity,
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Delivery Charge</span>
                        <span>
                          {detailOrder.order.delivery_charge <= 0
                            ? "Free"
                            : formatBdtEnglish(detailOrder.order.delivery_charge)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-[#10334B]">
                        <span>Total COD Payable</span>
                        <span className="text-[#138B89]">
                          {formatBdtEnglish(detailOrder.order.total_amount)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Update Status */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Update Order Status
                    </h3>
                    <div className="mt-2.5 space-y-2.5">
                      <select
                        value={drawerStatus}
                        onChange={(e) =>
                          setDrawerStatus(e.target.value as OrderStatus)
                        }
                        className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm font-semibold text-[#10334B] outline-none focus:border-[#138B89]"
                      >
                        {ORDER_STATUS_VALUES.map((st) => (
                          <option key={st} value={st}>
                            {ORDER_STATUS_META[st].label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={drawerNote}
                        onChange={(e) => setDrawerNote(e.target.value)}
                        placeholder="Optional internal note (e.g. Steadfast CN#...)"
                        className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89]"
                      />
                      <button
                        type="button"
                        disabled={updatingId === detailOrder.order.id}
                        onClick={() =>
                          void handleStatusChange(
                            detailOrder.order.id,
                            drawerStatus,
                            drawerNote,
                          )
                        }
                        className="w-full rounded-xl bg-[#138B89] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#0F716F] disabled:opacity-60"
                      >
                        {updatingId === detailOrder.order.id
                          ? "Saving..."
                          : "Save Status Update"}
                      </button>
                    </div>
                  </div>

                  {/* Meta CAPI Outbox */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Meta CAPI Tracking
                      </h3>
                      {detailOrder.metaOutbox &&
                        detailOrder.metaOutbox.status !== "sent" && (
                          <button
                            type="button"
                            disabled={retryingMeta}
                            onClick={() => void handleRetryMeta(detailOrder.order.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#10334B] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#138B89] disabled:opacity-60"
                          >
                            <RotateCw
                              className={`h-3 w-3 ${retryingMeta ? "animate-spin" : ""}`}
                            />
                            <span>Retry CAPI</span>
                          </button>
                        )}
                    </div>
                    <div className="mt-2 space-y-1 text-xs text-slate-600">
                      <div>
                        <span className="font-semibold text-slate-800">Event ID:</span>{" "}
                        <code className="rounded bg-slate-100 px-1.5 py-0.5">
                          {detailOrder.order.event_id}
                        </code>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">Attempts:</span>{" "}
                        {detailOrder.metaOutbox?.attempts ?? 0}
                      </div>
                      {detailOrder.metaOutbox?.sent_at && (
                        <div>
                          <span className="font-semibold text-slate-800">Sent At:</span>{" "}
                          {formatDhakaDateTime(detailOrder.metaOutbox.sent_at)}
                        </div>
                      )}
                      {detailOrder.metaOutbox?.last_error && (
                        <div className="mt-1.5 rounded-lg bg-rose-50 p-2 text-rose-700">
                          <span className="font-bold">Last Error:</span>{" "}
                          {detailOrder.metaOutbox.last_error}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Attribution Details */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Ad & Click Attribution
                      </h3>
                      {detailOrder.order.ctwa_clid ||
                      detailOrder.order.fbclid ||
                      detailOrder.order.fbc ||
                      detailOrder.order.campaign_id ||
                      detailOrder.order.adset_id ||
                      detailOrder.order.ad_id ||
                      detailOrder.order.utm_source ||
                      detailOrder.order.utm_medium ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                          Attributed
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                          Unattributed
                        </span>
                      )}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs text-slate-600">
                      <div>
                        <span className="font-semibold text-slate-800">ctwa_clid:</span>{" "}
                        {detailOrder.order.ctwa_clid ?? "—"}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">fbclid:</span>{" "}
                        {detailOrder.order.fbclid ?? "—"}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">campaign_id:</span>{" "}
                        {detailOrder.order.campaign_id ?? "—"}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">adset_id:</span>{" "}
                        {detailOrder.order.adset_id ?? "—"}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">ad_id:</span>{" "}
                        {detailOrder.order.ad_id ?? "—"}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">UTM:</span>{" "}
                        {detailOrder.order.utm_source || detailOrder.order.utm_medium
                          ? `${detailOrder.order.utm_source ?? "—"} / ${detailOrder.order.utm_medium ?? "—"}`
                          : "—"}
                      </div>
                    </div>
                  </div>

                  {/* Status History Timeline */}
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Status History Timeline
                    </h3>
                    <div className="mt-3 space-y-3">
                      {detailOrder.history.map((item) => (
                        <div
                          key={item.id}
                          className="border-l-2 border-[#138B89] pl-3 text-xs"
                        >
                          <div className="font-bold text-[#10334B]">
                            {item.old_status} &rarr; {item.new_status}
                          </div>
                          <div className="text-slate-500">
                            {item.changed_by_name ?? "System"} ·{" "}
                            {formatDhakaDateTime(item.created_at)}
                          </div>
                          {item.note && (
                            <div className="mt-0.5 text-slate-700">{item.note}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Print Preview Modal (screen only) */}
        {printOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10334B]/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-base font-extrabold text-[#10334B]">
                  COD Courier Invoice Slip
                </h3>
                <button
                  type="button"
                  onClick={() => setPrintOrder(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <CourierInvoiceContent order={printOrder} />
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPrintOrder(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#10334B] px-4 py-2 text-sm font-bold text-white hover:bg-[#138B89]"
                >
                  <Printer className="h-4 w-4" />
                  <span>Print Now</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <WhatsappOrderModal
          open={createModalOpen}
          products={products}
          onClose={() => setCreateModalOpen(false)}
          onCreated={async (orderNumber) => {
            showToast(
              "ok",
              `Order ${orderNumber} created and CAPI Purchase queued.`,
            );
            await fetchOrders();
          }}
        />
      </div>

      {/* Print-Only Courier Invoice Sheet */}
      {printOrder && (
        <div className="print-only hidden">
          <CourierInvoiceContent order={printOrder} />
        </div>
      )}
    </>
  );
}
