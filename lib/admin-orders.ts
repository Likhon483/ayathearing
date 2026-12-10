import { and, desc, eq, gte, inArray, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  metaEventOutbox,
  ORDER_STATUS_VALUES,
  orders,
  type OrderStatus,
} from "@/db/schema";
import { sanitizeOutboxErrorForUi } from "@/lib/meta/capi";

export type DateRangeFilter = "today" | "7d" | "30d" | "all";

export interface OrderQueryParams {
  q?: string;
  status?: string;
  range?: string;
  limit?: number;
}

export interface AdminOrderListItem {
  id: number;
  order_number: string;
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
  applied: { q: string; status: OrderStatus | "all"; range: DateRangeFilter };
}> {
  const q = (params.q ?? "").trim();
  const range = normalizeDateRange(params.range);
  const status = normalizeStatusFilter(params.status);
  const limit = Math.min(Math.max(params.limit ?? 200, 1), 1000);

  const baseConditions = buildBaseConditions(q, range);
  const baseWhere = baseConditions.length > 0 ? and(...baseConditions) : undefined;

  const listConditions = [...baseConditions];
  if (status !== "all") {
    listConditions.push(eq(orders.status, status));
  }
  const listWhere = listConditions.length > 0 ? and(...listConditions) : undefined;

  const [rows, statusAggregateRows] = await Promise.all([
    db
      .select({
        id: orders.id,
        order_number: orders.order_number,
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
        count: sql<number>`COUNT(*)`,
        totalValue: sql<number>`COALESCE(SUM(${orders.total_amount}), 0)`,
      })
      .from(orders)
      .where(baseWhere)
      .groupBy(orders.status),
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

  let totalOrders = 0;
  let totalPlacedValue = 0;
  let totalDeliveredValue = 0;

  for (const agg of statusAggregateRows) {
    const cnt = Number(agg.count) || 0;
    const val = Number(agg.totalValue) || 0;
    if (agg.status in statusCounts) {
      statusCounts[agg.status] = cnt;
    }
    totalOrders += cnt;
    totalPlacedValue += val;
    if (agg.status === "delivered") {
      totalDeliveredValue += val;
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

  const serializedOrders: AdminOrderListItem[] = rows.map((row) => ({
    id: row.id,
    order_number: row.order_number,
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
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    meta_status: row.meta_status ?? "pending",
    meta_attempts: Number(row.meta_attempts ?? 0),
    meta_last_error: sanitizeOutboxErrorForUi(row.meta_last_error),
    phone_order_count: phoneCountMap.get(row.phone) ?? 1,
  }));

  return {
    orders: serializedOrders,
    summary: {
      totalOrders,
      totalPlacedValue,
      totalDeliveredValue,
      statusCounts,
    },
    applied: { q, status, range },
  };
}
