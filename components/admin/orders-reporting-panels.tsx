"use client";

import { useState } from "react";
import { Activity, BarChart3, ChevronDown, ChevronUp, Radio } from "lucide-react";
import type { OrderReportingSummary } from "@/lib/admin-orders";
import { formatBdtEnglish } from "@/lib/format";
import { OrderSourceBadge } from "@/components/admin/status-badge";

export function OrdersReportingPanels({
  reporting,
}: {
  reporting: OrderReportingSummary;
}) {
  const [expanded, setExpanded] = useState(true);
  const { orderSummary, metaTrackingSummary, attributionSummary } = reporting;

  return (
    <div className="rounded-2xl border border-[#D7E6EE] bg-white shadow-xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-5 py-3.5 text-left"
      >
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#138B89]" />
          <span className="text-sm font-extrabold text-[#10334B]">
            Channel Sales, Meta Tracking & Attribution Reports
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
          <span>{expanded ? "Hide" : "Show"}</span>
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-slate-100 p-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Panel 1: Order Summary */}
            <div className="rounded-xl border border-slate-200 bg-[#F8FBFD] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#10334B]">
                  Order Summary (by Channel & Outcome)
                </h3>
                <span className="text-[11px] font-semibold text-slate-500">
                  Gross & Delivered
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
                <MetricCell
                  label="Website Orders"
                  value={`${orderSummary.websiteOrders}`}
                  sub={formatBdtEnglish(orderSummary.websiteSales)}
                />
                <MetricCell
                  label="WhatsApp Orders"
                  value={`${orderSummary.whatsappOrders}`}
                  sub={formatBdtEnglish(orderSummary.whatsappSales)}
                />
                <MetricCell
                  label="Manual Orders"
                  value={`${orderSummary.manualOrders}`}
                  sub={formatBdtEnglish(orderSummary.manualSales)}
                />
                <MetricCell
                  label="Overall Orders"
                  value={`${orderSummary.overallOrders}`}
                  sub={formatBdtEnglish(orderSummary.overallSales)}
                  highlight
                />
                <MetricCell
                  label="Delivered Sales"
                  value={`${orderSummary.deliveredOrders}`}
                  sub={formatBdtEnglish(orderSummary.deliveredSales)}
                  tone="emerald"
                />
                <MetricCell
                  label="Cancelled Orders"
                  value={`${orderSummary.cancelledOrders}`}
                  sub={formatBdtEnglish(orderSummary.cancelledSales)}
                  tone="rose"
                />
              </div>
            </div>

            {/* Panel 2: Meta Tracking Summary */}
            <div className="rounded-xl border border-slate-200 bg-[#F8FBFD] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#10334B]">
                  <Activity className="h-3.5 w-3.5 text-[#138B89]" />
                  <span>Meta Tracking Summary</span>
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-[#138B89]">
                  <Radio className="h-3 w-3" />
                  CAPI Outbox
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <MetricCell
                  label="Total Events"
                  value={`${metaTrackingSummary.totalPurchaseEvents}`}
                />
                <MetricCell
                  label="Website CAPI"
                  value={`${metaTrackingSummary.websiteCapiEvents}`}
                />
                <MetricCell
                  label="WA / Manual CAPI"
                  value={`${metaTrackingSummary.whatsappCapiEvents}`}
                />
                <MetricCell
                  label="Sent"
                  value={`${metaTrackingSummary.sentCount}`}
                  tone="emerald"
                />
                <MetricCell
                  label="Pending"
                  value={`${metaTrackingSummary.pendingCount}`}
                  tone="amber"
                />
                <MetricCell
                  label="Failed"
                  value={`${metaTrackingSummary.failedCount}`}
                  tone="rose"
                />
                <MetricCell
                  label="Retry Required"
                  value={`${metaTrackingSummary.retryRequiredCount}`}
                  tone={metaTrackingSummary.retryRequiredCount > 0 ? "rose" : "default"}
                />
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-slate-600">
                {metaTrackingSummary.deduplicationNote}
              </p>
            </div>
          </div>

          {/* Panel 3: Attribution Summary */}
          <div className="rounded-xl border border-slate-200 bg-[#F8FBFD] p-4">
            <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#10334B]">
                Attribution Summary
              </h3>
              <span className="text-[11px] text-slate-500">
                Orders without Click/UTM IDs are strictly grouped as Unattributed
              </span>
            </div>

            {attributionSummary.length === 0 ? (
              <p className="py-3 text-xs text-slate-500">
                No orders in the current filter range.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 pr-3">Attribution</th>
                      <th className="py-2 pr-3">Campaign / AdSet / Ad</th>
                      <th className="py-2 pr-3">UTM Source / Medium</th>
                      <th className="py-2 pr-3 text-right">Orders</th>
                      <th className="py-2 pr-3 text-right">Gross Sales</th>
                      <th className="py-2 text-right">Delivered</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {attributionSummary.map((row) => (
                      <tr key={row.key}>
                        <td className="py-2 pr-3">
                          <OrderSourceBadge source={row.source} />
                        </td>
                        <td className="py-2 pr-3">
                          {row.attributed ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                              Attributed
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                              Unattributed
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">
                          {row.campaign_id || row.adset_id || row.ad_id
                            ? [row.campaign_id, row.adset_id, row.ad_id]
                                .filter(Boolean)
                                .join(" / ")
                            : "—"}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          {row.utm_source || row.utm_medium
                            ? [row.utm_source, row.utm_medium]
                                .filter(Boolean)
                                .join(" / ")
                            : "—"}
                        </td>
                        <td className="py-2 pr-3 text-right font-bold text-[#10334B]">
                          {row.orderCount}
                        </td>
                        <td className="py-2 pr-3 text-right font-bold text-[#10334B]">
                          {formatBdtEnglish(row.salesTotal)}
                        </td>
                        <td className="py-2 text-right font-semibold text-emerald-700">
                          {row.deliveredCount} ({formatBdtEnglish(row.deliveredSales)})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MetricCell({
  label,
  value,
  sub,
  highlight = false,
  tone = "default",
}: {
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
  tone?: "default" | "emerald" | "rose" | "amber";
}) {
  const valueClass =
    tone === "emerald"
      ? "text-emerald-700"
      : tone === "rose"
        ? "text-rose-700"
        : tone === "amber"
          ? "text-amber-700"
          : "text-[#10334B]";

  return (
    <div
      className={`rounded-lg border p-2.5 ${
        highlight
          ? "border-[#138B89]/40 bg-white"
          : "border-slate-200/80 bg-white"
      }`}
    >
      <div className="text-[11px] font-semibold text-slate-500">{label}</div>
      <div className={`mt-0.5 text-base font-extrabold ${valueClass}`}>
        {value}
      </div>
      {sub && <div className="text-[11px] font-semibold text-slate-500">{sub}</div>}
    </div>
  );
}
