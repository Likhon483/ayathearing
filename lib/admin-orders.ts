import { and, desc, eq, gte, inArray, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  metaEventOutbox,
  ORDER_SOURCE_VALUES,
  ORDER_STATUS_VALUES,
  orders,
  type OrderSource,
  type OrderStatus,
} from "@/db/schema";
import {
  DEFAULT_MAX_META_ATTEMPTS,
  sanitizeOutboxErrorForUi,
} from "@/lib/meta/capi";

export type DateRangeFilter = "today" | "7d" | "30d" | "all";
export type OrderSourceFilter = OrderSource | "all";

export interface OrderQueryParams {
  q?: string;
  status?: string;
  source?: string;
  range?: string;
  limit?: number;
}

export interface AdminOrderListItem {
  id: number;
  order_number: string;
  order_source: OrderSource;
  product_slug: string;
  product_name: string;
  unit_price: number;
  quantity: number;
  delivery_charge: number;
  total_amount: number;
  customer_name: string;
  phone: string;
  district: string;
  upazila: string;
  full_address: string;
  note: string | null;
  status: OrderStatus;
  event_id: string;
  ctwa_clid: string | null;
  fbclid: string | null;
  fbc: string | null;
  fbp: string | null;
  campaign_id: string | null;
  adset_id: string | null;
  ad_id: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  is_attributed: boolean;
  created_at: string;
  updated_at: string;
  meta_status: string;
  meta_attempts: number;
  meta_last_error: string | null;
  phone_order_count: number;
}

export interface OrderKpiSummary {
  totalOrders: number;
  totalPlacedValue: number;
  totalDeliveredValue: number;
  statusCounts: Record<OrderStatus, number>;
  sourceCounts: Record<OrderSource, number>;
}

export interface OrderReportingSummary {
  orderSummary: {
    websiteOrders: number;
    websiteSales: number;
    whatsappOrders: number;
    whatsappSales: number;
    manualOrders: number;
    manualSales: number;
    overallOrders: number;
    overallSales: number;
    deliveredOrders: number;
    deliveredSales: number;
    cancelledOrders: number;
    cancelledSales: number;
  };
  metaTrackingSummary: {
    totalPurchaseEvents: number;
    websiteCapiEvents: number;
    whatsappCapiEvents: number;
    sentCount: number;
    pendingCount: number;
    failedCount: number;
    retryRequiredCount: number;
    deduplicationNote: string;
  };
  attributionSummary: Array<{
    key: string;
    source: OrderSource;
    campaign_id: string | null;
    adset_id: string | null;
    ad_id: string | null;
    utm_source: string | null;
    utm_medium: string | null;
    attributed: boolean;
    orderCount: number;
    salesTotal: number;
    deliveredCount: number;
    deliveredSales: number;
  }>;
}

function getDhakaRangeStart(range: DateRangeFilter): Date | null {
  if (range === "all") return null;

  // Dhaka is UTC+6 year-round (no DST)
  const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
  const nowDhaka = new Date(Date.now() + DHAKA_OFFSET_MS);
  const startOfTodayDhakaUtcMs =
    Date.UTC(
      nowDhaka.getUTCFullYear(),
      nowDhaka.getUTCMonth(),
      nowDhaka.getUTCDate(),
      0,
      0,
      0,
      0,
    ) - DHAKA_OFFSET_MS;

  if (range === "today") {
    return new Date(startOfTodayDhakaUtcMs);
  }
  if (range === "7d") {
    return new Date(startOfTodayDhakaUtcMs - 6 * 24 * 60 * 60 * 1000);
  }
  return new Date(startOfTodayDhakaUtcMs - 29 * 24 * 60 * 60 * 1000);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function normalizeDateRange(value?: string): DateRangeFilter {
  if (value === "today" || value === "7d" || value === "30d" || value === "all") {
    return value;
  }
  return "all";
}

export function normalizeStatusFilter(value?: string): OrderStatus | "all" {
  if (value && (ORDER_STATUS_VALUES as readonly string[]).includes(value)) {
    return value as OrderStatus;
  }
  return "all";
}

export function normalizeSourceFilter(value?: string): OrderSourceFilter {
  if (value && (ORDER_SOURCE_VALUES as readonly string[]).includes(value)) {
    return value as OrderSource;
  }
  return "all";
}

export function hasConfirmedAttribution(row: {
  ctwa_clid?: string | null;
  fbclid?: string | null;
  fbc?: string | null;
  campaign_id?: string | null;
  adset_id?: string | null;
  ad_id?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
}): boolean {
  return Boolean(
    row.ctwa_clid ||
      row.fbclid ||
      row.fbc ||
      row.campaign_id ||
      row.adset_id ||
      row.ad_id ||
      row.utm_source ||
      row.utm_medium,
  );
}

function buildBaseConditions(q: string, range: DateRangeFilter): SQL[] {
  const conditions: SQL[] = [];
  const startDate = getDhakaRangeStart(range);

  if (startDate) {
    conditions.push(gte(orders.created_at, startDate));
  }

  if (q.length > 0) {
    const pattern = `%${escapeLike(q)}%`;
    const searchCond = or(
      like(orders.order_number, pattern),
      like(orders.phone, pattern),
      like(orders.customer_name, pattern),
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  return conditions;
}

export async function queryAdminOrders(params: OrderQueryParams): Promise<{
  orders: AdminOrderListItem[];
  summary: OrderKpiSummary;
  reporting: OrderReportingSummary;
  applied: {
    q: string;
    status: OrderStatus | "all";
    source: OrderSourceFilter;
    range: DateRangeFilter;
  };
}> {
  const q = (params.q ?? "").trim();
  const range = normalizeDateRange(params.range);
  const status = normalizeStatusFilter(params.status);
  const source = normalizeSourceFilter(params.source);
  const limit = Math.min(Math.max(params.limit ?? 200, 1), 1000);

  const baseConditions = buildBaseConditions(q, range);
  const baseWhere = baseConditions.length > 0 ? and(...baseConditions) : undefined;

  const listConditions = [...baseConditions];
  if (status !== "all") {
    listConditions.push(eq(orders.status, status));
  }
  if (source !== "all") {
    listConditions.push(eq(orders.order_source, source));
  }
  const listWhere = listConditions.length > 0 ? and(...listConditions) : undefined;

  const [rows, reportingRows] = await Promise.all([
    db
      .select({
        id: orders.id,
        order_number: orders.order_number,
        order_source: orders.order_source,
        product_slug: orders.product_slug,
        product_name: orders.product_name,
        unit_price: orders.unit_price,
        quantity: orders.quantity,
        delivery_charge: orders.delivery_charge,
        total_amount: orders.total_amount,
        customer_name: orders.customer_name,
        phone: orders.phone,
        district: orders.district,
        upazila: orders.upazila,
        full_address: orders.full_address,
        note: orders.note,
        status: orders.status,
        event_id: orders.event_id,
        ctwa_clid: orders.ctwa_clid,
        fbclid: orders.fbclid,
        fbc: orders.fbc,
        fbp: orders.fbp,
        campaign_id: orders.campaign_id,
        adset_id: orders.adset_id,
        ad_id: orders.ad_id,
        utm_source: orders.utm_source,
        utm_medium: orders.utm_medium,
        created_at: orders.created_at,
        updated_at: orders.updated_at,
        meta_status: metaEventOutbox.status,
        meta_attempts: metaEventOutbox.attempts,
        meta_last_error: metaEventOutbox.last_error,
      })
      .from(orders)
      .leftJoin(metaEventOutbox, eq(metaEventOutbox.order_id, orders.id))
      .where(listWhere)
      .orderBy(desc(orders.created_at), desc(orders.id))
      .limit(limit),
    db
      .select({
        status: orders.status,
        order_source: orders.order_source,
        total_amount: orders.total_amount,
        ctwa_clid: orders.ctwa_clid,
        fbclid: orders.fbclid,
        fbc: orders.fbc,
        campaign_id: orders.campaign_id,
        adset_id: orders.adset_id,
        ad_id: orders.ad_id,
        utm_source: orders.utm_source,
        utm_medium: orders.utm_medium,
        outbox_id: metaEventOutbox.id,
        outbox_status: metaEventOutbox.status,
        outbox_attempts: metaEventOutbox.attempts,
      })
      .from(orders)
      .leftJoin(metaEventOutbox, eq(metaEventOutbox.order_id, orders.id))
      .where(baseWhere),
  ]);

  const statusCounts: Record<OrderStatus, number> = {
    placed: 0,
    confirmed: 0,
    processing: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    returned: 0,
  };

  const sourceCounts: Record<OrderSource, number> = {
    website: 0,
    whatsapp: 0,
    manual: 0,
  };

  const orderSummary = {
    websiteOrders: 0,
    websiteSales: 0,
    whatsappOrders: 0,
    whatsappSales: 0,
    manualOrders: 0,
    manualSales: 0,
    overallOrders: 0,
    overallSales: 0,
    deliveredOrders: 0,
    deliveredSales: 0,
    cancelledOrders: 0,
    cancelledSales: 0,
  };

  const metaTrackingSummary = {
    totalPurchaseEvents: 0,
    websiteCapiEvents: 0,
    whatsappCapiEvents: 0,
    sentCount: 0,
    pendingCount: 0,
    failedCount: 0,
    retryRequiredCount: 0,
    deduplicationNote:
      "Website orders deduplicate Browser Pixel + Server CAPI via shared event_id (evt_/web_); WhatsApp/Manual orders send Server CAPI via isolated wa_<id>_purchase event_id.",
  };

  const attributionMap = new Map<
    string,
    OrderReportingSummary["attributionSummary"][number]
  >();

  for (const row of reportingRows) {
    const amount = Number(row.total_amount) || 0;
    const rowSource: OrderSource =
      row.order_source === "whatsapp" || row.order_source === "manual"
        ? row.order_source
        : "website";

    if (row.status in statusCounts) {
      statusCounts[row.status] += 1;
    }
    sourceCounts[rowSource] += 1;

    orderSummary.overallOrders += 1;
    orderSummary.overallSales += amount;

    if (rowSource === "website") {
      orderSummary.websiteOrders += 1;
      orderSummary.websiteSales += amount;
    } else if (rowSource === "whatsapp") {
      orderSummary.whatsappOrders += 1;
      orderSummary.whatsappSales += amount;
    } else {
      orderSummary.manualOrders += 1;
      orderSummary.manualSales += amount;
    }

    if (row.status === "delivered") {
      orderSummary.deliveredOrders += 1;
      orderSummary.deliveredSales += amount;
    }
    if (row.status === "cancelled") {
      orderSummary.cancelledOrders += 1;
      orderSummary.cancelledSales += amount;
    }

    if (row.outbox_id !== null) {
      metaTrackingSummary.totalPurchaseEvents += 1;
      if (rowSource === "website") {
        metaTrackingSummary.websiteCapiEvents += 1;
      } else {
        metaTrackingSummary.whatsappCapiEvents += 1;
      }

      if (row.outbox_status === "sent") {
        metaTrackingSummary.sentCount += 1;
      } else if (row.outbox_status === "failed") {
        metaTrackingSummary.failedCount += 1;
        if (Number(row.outbox_attempts ?? 0) < DEFAULT_MAX_META_ATTEMPTS) {
          metaTrackingSummary.retryRequiredCount += 1;
        }
      } else {
        metaTrackingSummary.pendingCount += 1;
        metaTrackingSummary.retryRequiredCount += 1;
      }
    }

    const attributed = hasConfirmedAttribution(row);
    const groupKey = attributed
      ? [
          rowSource,
          row.campaign_id ?? "",
          row.adset_id ?? "",
          row.ad_id ?? "",
          row.utm_source ?? "",
          row.utm_medium ?? "",
        ].join("|")
      : `${rowSource}|__UNATTRIBUTED__`;

    const existingGroup = attributionMap.get(groupKey);
    if (existingGroup) {
      existingGroup.orderCount += 1;
      existingGroup.salesTotal += amount;
      if (row.status === "delivered") {
        existingGroup.deliveredCount += 1;
        existingGroup.deliveredSales += amount;
      }
    } else {
      attributionMap.set(groupKey, {
        key: groupKey,
        source: rowSource,
        campaign_id: attributed ? row.campaign_id : null,
        adset_id: attributed ? row.adset_id : null,
        ad_id: attributed ? row.ad_id : null,
        utm_source: attributed ? row.utm_source : null,
        utm_medium: attributed ? row.utm_medium : null,
        attributed,
        orderCount: 1,
        salesTotal: amount,
        deliveredCount: row.status === "delivered" ? 1 : 0,
        deliveredSales: row.status === "delivered" ? amount : 0,
      });
    }
  }

  const distinctPhones = Array.from(new Set(rows.map((r) => r.phone)));
  const phoneCountMap = new Map<string, number>();

  if (distinctPhones.length > 0) {
    const phoneCounts = await db
      .select({
        phone: orders.phone,
        count: sql<number>`COUNT(*)`,
      })
      .from(orders)
      .where(inArray(orders.phone, distinctPhones))
      .groupBy(orders.phone);

    for (const pc of phoneCounts) {
      phoneCountMap.set(pc.phone, Number(pc.count) || 1);
    }
  }

  const serializedOrders: AdminOrderListItem[] = rows.map((row) => {
    const normalizedSource: OrderSource =
      row.order_source === "whatsapp" || row.order_source === "manual"
        ? row.order_source
        : "website";
    return {
      id: row.id,
      order_number: row.order_number,
      order_source: normalizedSource,
      product_slug: row.product_slug,
      product_name: row.product_name,
      unit_price: row.unit_price,
      quantity: row.quantity,
      delivery_charge: row.delivery_charge,
      total_amount: row.total_amount,
      customer_name: row.customer_name,
      phone: row.phone,
      district: row.district,
      upazila: row.upazila,
      full_address: row.full_address,
      note: row.note,
      status: row.status,
      event_id: row.event_id,
      ctwa_clid: row.ctwa_clid,
      fbclid: row.fbclid,
      fbc: row.fbc,
      fbp: row.fbp,
      campaign_id: row.campaign_id,
      adset_id: row.adset_id,
      ad_id: row.ad_id,
      utm_source: row.utm_source,
      utm_medium: row.utm_medium,
      is_attributed: hasConfirmedAttribution(row),
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
      meta_status: row.meta_status ?? (row.status === "cancelled" ? "skipped" : "pending"),
      meta_attempts: Number(row.meta_attempts ?? 0),
      meta_last_error: sanitizeOutboxErrorForUi(row.meta_last_error),
      phone_order_count: phoneCountMap.get(row.phone) ?? 1,
    };
  });

  const attributionSummary = Array.from(attributionMap.values()).sort(
    (a, b) => b.orderCount - a.orderCount,
  );

  return {
    orders: serializedOrders,
    summary: {
      totalOrders: orderSummary.overallOrders,
      totalPlacedValue: orderSummary.overallSales,
      totalDeliveredValue: orderSummary.deliveredSales,
      statusCounts,
      sourceCounts,
    },
    reporting: {
      orderSummary,
      metaTrackingSummary,
      attributionSummary,
    },
    applied: { q, status, source, range },
  };
}
