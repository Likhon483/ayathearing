import { after, NextRequest } from "next/server";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import {
  extractClientIpFromHeaders,
  saveVisitorAttribution,
} from "@/lib/meta/attribution";
import { dispatchMetaOutboxById } from "@/lib/meta/capi";
import { sendNewOrderTelegramAlert } from "@/lib/notifications/telegram";
import { createCodOrder, OrderServiceError } from "@/lib/orders";
import { checkRateLimit } from "@/lib/rate-limit";
import { createOrderSchema, normalizeBdPhone } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonWithCors(
        request,
        { success: false, error: "অবৈধ অনুরোধ ফরম্যাট (Invalid JSON)।" },
        { status: 400 },
      );
    }

    if (
      typeof rawBody === "object" &&
      rawBody !== null &&
      "honeypot" in rawBody &&
      typeof (rawBody as Record<string, unknown>).honeypot === "string" &&
      ((rawBody as Record<string, unknown>).honeypot as string).trim().length > 0
    ) {
      return jsonWithCors(
        request,
        { success: false, error: "Invalid request." },
        { status: 400 },
      );
    }

    const parsed = createOrderSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return jsonWithCors(
        request,
        {
          success: false,
          error: firstIssue?.message ?? "অনুগ্রহ করে সকল তথ্য সঠিকভাবে পূরণ করুন।",
          fieldErrors: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const clientIp = extractClientIpFromHeaders(request.headers);
    const ipRateKey = `order:ip:${clientIp ?? "unknown"}`;
    const ipLimit = checkRateLimit(ipRateKey, 15, 10 * 60 * 1000);
    if (!ipLimit.allowed) {
      return jsonWithCors(
        request,
        {
          success: false,
          error: "অতিরিক্ত অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।",
        },
        {
          status: 429,
          headers: { "Retry-After": String(ipLimit.retryAfterSeconds) },
        },
      );
    }

    const normalizedPhone = normalizeBdPhone(parsed.data.phone);
    if (normalizedPhone) {
      const phoneLimit = checkRateLimit(`order:phone:${normalizedPhone}`, 6, 10 * 60 * 1000);
      if (!phoneLimit.allowed) {
        return jsonWithCors(
          request,
          {
            success: false,
            error:
              "এই নম্বর থেকে কিছুক্ষণ আগে একাধিক অর্ডার করা হয়েছে। সাহায্যের জন্য 01402038494 নম্বরে কল করুন।",
          },
          {
            status: 429,
            headers: { "Retry-After": String(phoneLimit.retryAfterSeconds) },
          },
        );
      }
    }

    const result = await createCodOrder(parsed.data, {
      clientIp,
      userAgent: request.headers.get("user-agent"),
      referer: request.headers.get("referer"),
    });

    if (!result.deduplicated) {
      const outboxId = result.outboxId;
      after(async () => {
        const tasks: Promise<unknown>[] = [
          sendNewOrderTelegramAlert({
            orderNumber: result.orderNumber,
            productName: result.productName,
            quantity: result.quantity,
            totalAmount: result.totalAmount,
            customerName: result.customerName,
            phone: result.phone,
            fullAddress: result.fullAddress,
          }),
          saveVisitorAttribution({
            phone: result.phone,
            customerName: result.customerName,
            city: parsed.data.district || null,
            fbp: parsed.data.fbp ?? null,
            fbc: parsed.data.fbc ?? null,
            fbclid: parsed.data.fbclid ?? null,
            clientIp,
            userAgent: request.headers.get("user-agent"),
            sourceUrl: parsed.data.event_source_url ?? request.headers.get("referer"),
            lastEventName: "Purchase",
          }),
        ];

        if (outboxId !== null) {
          tasks.push(dispatchMetaOutboxById(outboxId));
        }

        const settled = await Promise.allSettled(tasks);
        for (const item of settled) {
          if (item.status === "rejected") {
            console.error("[POST /api/orders] Post-response task error:", item.reason);
          }
        }
      });
    }

    return jsonWithCors(
      request,
      {
        success: true,
        order_number: result.orderNumber,
        total_amount: result.totalAmount,
        quantity: result.quantity,
        event_id: result.eventId,
        currency: result.currency,
        deduplicated: result.deduplicated,
      },
      { status: result.deduplicated ? 200 : 201 },
    );
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return jsonWithCors(
        request,
        { success: false, error: error.message },
        { status: error.statusCode },
      );
    }

    console.error("[POST /api/orders] Unexpected error:", error);
    return jsonWithCors(
      request,
      {
        success: false,
        error: "অর্ডার প্রক্রিয়া করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন বা 01402038494 নম্বরে কল করুন।",
      },
      { status: 500 },
    );
  }
}
