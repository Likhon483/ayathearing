import { getAppUrl, stripWrappingQuotes } from "@/lib/env";

export interface TelegramOrderAlertInput {
  orderNumber: string;
  productName: string;
  quantity: number;
  totalAmount: number;
  customerName: string;
  phone: string;
  fullAddress: string;
}

export async function sendNewOrderTelegramAlert(
  order: TelegramOrderAlertInput,
): Promise<void> {
  const token = stripWrappingQuotes(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = stripWrappingQuotes(process.env.TELEGRAM_CHAT_ID);

  if (!token || !chatId) {
    return;
  }

  const adminUrl = `${getAppUrl()}/admin`;
  const text = [
    `🔔 নতুন অর্ডার এসেছে! (#${order.orderNumber})`,
    "",
    `📦 প্রোডাক্ট: ${order.productName} (${order.quantity}টি)`,
    `💰 মোট বিল: ৳${order.totalAmount} (Cash on Delivery)`,
    "",
    `👤 নাম: ${order.customerName}`,
    `📞 মোবাইল: ${order.phone}`,
    `📍 ঠিকানা: ${order.fullAddress}`,
    "",
    `🔗 অর্ডার ম্যানেজ করুন: ${adminUrl}`,
  ].join("\n");

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(8_000),
      },
    );

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.error(
        `[telegram] Failed to send order alert (${response.status}): ${body.slice(0, 300)}`,
      );
    }
  } catch (error) {
    console.error("[telegram] Error sending order alert:", error);
  }
}
