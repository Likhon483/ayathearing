import { formatBdtBangla, toBanglaDigits } from "@/lib/format";
import type { CreateOrderResult } from "@/lib/orders";
import type {
  ActiveProductSummary,
  TranscriptMessageItem,
} from "./ai-detector";

const GEMINI_MODEL = "gemini-2.5-flash";

export interface GenerateAutoReplyParams {
  messages: TranscriptMessageItem[];
  customerNameHint: string | null;
  availableProducts: ActiveProductSummary[];
  existingOrderNumber: string | null;
  apiKey: string;
  fetchFn?: typeof fetch;
}

export function buildAutoOrderConfirmationMessage(
  order: CreateOrderResult,
): string {
  return [
    `আসসালামু আলাইকুম ${order.customerName}! আপনার ক্যাশ-অন-ডেলিভারি অর্ডারটি সফলভাবে কনফার্ম হয়েছে।`,
    "",
    `অর্ডার আইডি: ${order.orderNumber}`,
    `প্রোডাক্ট: ${order.productName} (${toBanglaDigits(order.quantity)}টি)`,
    `মোট বিল: ${formatBdtBangla(order.totalAmount)} (Cash on Delivery)`,
    `ঠিকানা: ${order.fullAddress}`,
    "",
    "আমাদের প্রতিনিধি শীঘ্রই কুরিয়ারের মাধ্যমে ডেলিভারি প্রক্রিয়া শুরু করবেন। যেকোনো সহায়তার জন্য কল করুন: 01402-038494 (AYAT Hearing Care)।",
  ].join("\n");
}

function formatProductCatalogForPrompt(
  products: ActiveProductSummary[],
): string {
  return products
    .map((p) => {
      const deliveryLabel =
        p.delivery_charge === 0
          ? "সম্পূর্ণ ফ্রি ডেলিভারি (সারা বাংলাদেশ)"
          : typeof p.delivery_charge === "number"
            ? `${p.delivery_charge} টাকা ডেলিভারি চার্জ`
            : "কুরিয়ার ডেলিভারি";
      const warranty = p.warranty_text ?? "৩ মাসের রিপ্লেসমেন্ট ওয়ারেন্টি";
      const deliveryTime =
        p.delivery_time_text ?? "ঢাকায় ২৪–৪৮ ঘণ্টা, সারাদেশে ২–৪ কর্মদিবস";
      const regular = p.regular_price ? `, রেগুলার মূল্য ৳${p.regular_price}` : "";
      return `- ${p.name} (slug: ${p.slug}): অফার মূল্য ৳${p.offer_price}${regular}, ${deliveryLabel}, ওয়ারেন্টি: ${warranty}, ডেলিভারি সময়: ${deliveryTime}${p.subtitle ? `, বিবরণ: ${p.subtitle}` : ""}`;
    })
    .join("\n");
}

export async function generateBanglaWhatsAppAutoReply(
  params: GenerateAutoReplyParams,
): Promise<string | null> {
  const {
    messages,
    customerNameHint,
    availableProducts,
    existingOrderNumber,
    apiKey,
    fetchFn,
  } = params;

  if (!apiKey || messages.length === 0) {
    return null;
  }

  const transcript = messages
    .slice(-14)
    .map(
      (msg) =>
        `${msg.direction === "inbound" ? "Customer" : "Support"}: ${msg.body}`,
    )
    .join("\n");

  const productsBlock =
    availableProducts.length > 0
      ? formatProductCatalogForPrompt(availableProducts)
      : "- J-886 রিচার্জেবল হিয়ারিং ডিভাইস: অফার মূল্য ৳2,490, সারা বাংলাদেশে ফ্রি ডেলিভারি, ৩ মাসের রিপ্লেসমেন্ট ওয়ারেন্টি";

  const prompt = [
    "You are the warm, polite, helpful Bangladeshi Bangla customer support & order-closing WhatsApp assistant for AYAT Hearing Care (Better Hearing, Better Life).",
    "",
    "Live Catalog from Database:",
    productsBlock,
    "",
    "Key Verified J-886 Product & Service Details:",
    "- Payment Method: সম্পূর্ণ ক্যাশ-অন-ডেলিভারি (Cash on Delivery) — পন্য হাতে পেয়ে টাকা পরিশোধ করবেন, আগে কোনো অগ্রিম লাগবে না।",
    "- Battery Backup: একবার ফুল চার্জে সর্বোচ্চ ৫০ ঘণ্টা পর্যন্ত ব্যাকআপ দেয়।",
    "- Charging: সহজ Type-C চার্জিং সুবিধা (ব্যাটারি কেনার ঝামেলা নেই)।",
    "- Design & Use: অত্যন্ত হালকা ডিজাইন ও সহজ ON/OFF সুইচ — বয়স্করাও সহজে ব্যবহার করতে পারেন।",
    "- Helpline: 01402-038494",
    "",
    "Strict Reply Rules:",
    "1. Reply strictly in natural, polite, warm conversational Bangla (2 to 4 short sentences maximum, clean spacing).",
    "2. Directly answer the customer's question accurately (price, free delivery, Cash on Delivery, battery backup, Type-C charging, ease of use, or replacement warranty).",
    "3. NEVER make false medical cure claims (never claim the device medically cures deafness or permanently restores natural hearing; describe it accurately as a sound amplification / rechargeable hearing aid).",
    "4. Do NOT fabricate numbers, discounts, or policies beyond the verified facts above.",
    existingOrderNumber
      ? `5. Note: This customer already has order ${existingOrderNumber}. Answer their question politely and share helpline 01402-038494 if needed; do not ask them to place the same order again.`
      : "5. End gently by inviting them to confirm Cash on Delivery by sharing their: নাম (Name), মোবাইল নম্বর (Mobile Number), এবং পূর্ণ ডেলিভারি ঠিকানা (Full Delivery Address).",
    customerNameHint ? `Customer WhatsApp profile name: ${customerNameHint}` : "",
    "",
    "Recent Conversation:",
    transcript,
    "",
    "Write ONLY the Bangla WhatsApp reply text (no quotes, no JSON, no markdown code blocks):",
  ]
    .filter(Boolean)
    .join("\n");

  const impl = fetchFn ?? fetch;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const response = await impl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 320,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const replyText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!replyText) {
      return null;
    }

    return replyText.slice(0, 1500);
  } catch (error) {
    console.error("[whatsapp-ai-reply] Failed to generate reply:", error);
    return null;
  }
}
