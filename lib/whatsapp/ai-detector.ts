import { z } from "zod";
import { normalizeAsciiDigits, normalizeBdPhone } from "@/lib/validation";
import { callGeminiWithFallback } from "./gemini-client";

export interface TranscriptMessageItem {
  direction: "inbound" | "outbound";
  body: string;
  createdAt: Date;
}

export interface ActiveProductSummary {
  slug: string;
  name: string;
  subtitle?: string;
  offer_price: number;
  regular_price?: number;
  delivery_charge?: number;
  warranty_text?: string;
  delivery_time_text?: string;
  max_qty: number;
}

export interface DetectedWhatsAppOrder {
  customerName: string;
  phone: string;
  fullAddress: string;
  productSlug: string;
  quantity: number;
  note: string | null;
}

export type OrderDetailField = "name" | "phone" | "address";

export interface ExtractedOrderFields {
  customerName: string | null;
  phone: string | null;
  fullAddress: string | null;
  allThreePresent: boolean;
  missingFields: OrderDetailField[];
  model: string | null;
}

const geminiDetectionSchema = z.object({
  confirmed: z.boolean().optional().default(true),
  customer_name: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  full_address: z.string().nullable().optional(),
  product_slug: z.string().nullable().optional(),
  quantity: z.coerce.number().int().min(1).max(10).nullable().optional(),
  note: z.string().nullable().optional(),
});

const geminiOrderFieldsSchema = z.object({
  customer_name: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  full_address: z.string().nullable().optional(),
});

export interface DetectOrderParams {
  messages: TranscriptMessageItem[];
  customerNameHint: string | null;
  waPhone: string;
  availableProducts: ActiveProductSummary[];
  apiKey: string;
  fetchFn?: typeof fetch;
}

const BD_PHONE_IN_TEXT_REGEX =
  /(?:\+?88)?\s*[0০][1১][3-9৩-৯][\d০-৯\s\-().]{8,14}/g;

/**
 * Extracts any Bangladeshi mobile number (ASCII `01...` or Bangla `০১...`),
 * labeled customer name, and labeled address directly from inbound chat messages.
 */
export function extractOrderDetailsDeterministic(
  messages: TranscriptMessageItem[],
): {
  customerName: string | null;
  phone: string | null;
  fullAddress: string | null;
  hasContactSignals: boolean;
} {
  const inboundTexts = messages
    .filter((m) => m.direction === "inbound")
    .map((m) => m.body);

  let foundPhone: string | null = null;
  let foundName: string | null = null;
  let foundAddress: string | null = null;
  let hasContactSignals = false;

  for (const rawBody of inboundTexts) {
    const asciiCandidateMatches = rawBody.match(BD_PHONE_IN_TEXT_REGEX);
    if (asciiCandidateMatches) {
      for (const candidate of asciiCandidateMatches) {
        const normalized = normalizeBdPhone(candidate);
        if (normalized) {
          foundPhone = normalized;
          hasContactSignals = true;
        }
      }
    }

    const lines = rawBody.split(/\r?\n|[,;|]+/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const nameMatch = trimmed.match(
        /^(?:নাম|আমার\s*নাম|name)\s*[:=\-–—]?\s*(.+)$/i,
      );
      if (nameMatch?.[1]) {
        const cleanedName = normalizeAsciiDigits(nameMatch[1])
          .replace(/[.।]+$/, "")
          .trim();
        if (cleanedName.length >= 2 && !normalizeBdPhone(cleanedName)) {
          foundName = cleanedName.slice(0, 160);
          hasContactSignals = true;
        }
      }

      const addressMatch = trimmed.match(
        /^(?:ঠিকানা|ডেলিভারি\s*ঠিকানা|address|full\s*address)\s*[:=\-–—]?\s*(.+)$/i,
      );
      if (addressMatch?.[1]) {
        const cleanedAddr = addressMatch[1].replace(/[।]+$/, "").trim();
        if (cleanedAddr.length >= 4) {
          foundAddress = cleanedAddr.slice(0, 500);
          hasContactSignals = true;
        }
      }
    }

    // Also treat explicit district/road multi-line replies or standalone address hints as signals
    if (
      /(?:জেলা|থানা|উপজেলা|রোড|বাসা|বাড়ি|বাড়ি|ঢাকা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|মিরপুর|উত্তরা|ধানমন্ডি|district|upazila|road|house)/i.test(
        rawBody,
      )
    ) {
      hasContactSignals = true;
    }
  }

  return {
    customerName: foundName,
    phone: foundPhone,
    fullAddress: foundAddress,
    hasContactSignals,
  };
}

function buildMissingFieldsList(
  customerName: string | null,
  phone: string | null,
  fullAddress: string | null,
): OrderDetailField[] {
  const missing: OrderDetailField[] = [];
  if (!customerName) missing.push("name");
  if (!phone) missing.push("phone");
  if (!fullAddress) missing.push("address");
  return missing;
}

/**
 * Extracts Name, Bangladeshi Mobile Number (ASCII or Bangla digits `০১...`), and
 * Full Delivery Address across multi-turn inbound customer messages.
 * Used for the Manual Order Workflow (never inserts DB orders automatically).
 */
export async function extractOrderContactDetails(params: {
  messages: TranscriptMessageItem[];
  apiKey: string;
  fetchFn?: typeof fetch;
}): Promise<ExtractedOrderFields> {
  const { messages, apiKey, fetchFn } = params;

  const deterministic = extractOrderDetailsDeterministic(messages);
  if (
    deterministic.customerName &&
    deterministic.phone &&
    deterministic.fullAddress
  ) {
    return {
      customerName: deterministic.customerName,
      phone: deterministic.phone,
      fullAddress: deterministic.fullAddress,
      allThreePresent: true,
      missingFields: [],
      model: "deterministic",
    };
  }

  if (!deterministic.hasContactSignals || !apiKey.trim()) {
    const missing = buildMissingFieldsList(
      deterministic.customerName,
      deterministic.phone,
      deterministic.fullAddress,
    );
    return {
      customerName: deterministic.customerName,
      phone: deterministic.phone,
      fullAddress: deterministic.fullAddress,
      allThreePresent: missing.length === 0,
      missingFields: missing,
      model: null,
    };
  }

  const buildTranscript = (maxCount: number) =>
    messages
      .slice(-maxCount)
      .map(
        (msg) =>
          `${msg.direction === "inbound" ? "Customer" : "Support"}: ${msg.body}`,
      )
      .join("\n");

  const instructionBlock = [
    "Extract customer order contact details from the WhatsApp conversation below.",
    "Return ONLY valid JSON: {\"customer_name\": string|null, \"phone\": string|null, \"full_address\": string|null}",
    "Rules:",
    "1. Extract ONLY values explicitly provided by the Customer inside their messages (never invent or copy profile name unless stated as customer name).",
    "2. Accept both English (01...) and Bangla (০১...) digits for phone numbers, and return digits as written or normalized.",
    "3. Return null for any field not yet shared by the Customer.",
  ].join("\n");

  const userPrompt = `Conversation:\n${buildTranscript(16)}`;
  const gemmaPrompt = `${instructionBlock}\n\nConversation (last 6 messages):\n${buildTranscript(6)}`;

  try {
    const result = await callGeminiWithFallback({
      apiKey,
      systemInstruction: instructionBlock,
      prompt: userPrompt,
      gemmaPrompt,
      temperature: 0,
      responseMimeType: "application/json",
      timeoutMs: 6_000,
      fetchFn,
    });

    if (!result.ok) {
      const missing = buildMissingFieldsList(
        deterministic.customerName,
        deterministic.phone,
        deterministic.fullAddress,
      );
      return {
        customerName: deterministic.customerName,
        phone: deterministic.phone,
        fullAddress: deterministic.fullAddress,
        allThreePresent: missing.length === 0,
        missingFields: missing,
        model: null,
      };
    }

    const stripped = result.text
      .replace(/^```json\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const jsonMatch = stripped.match(/\{[\s\S]*\}/);
    const cleaned = jsonMatch ? jsonMatch[0] : stripped;
    const parsed = geminiOrderFieldsSchema.safeParse(JSON.parse(cleaned));

    const aiName = parsed.success ? parsed.data.customer_name?.trim() : null;
    const aiPhoneRaw = parsed.success ? parsed.data.phone?.trim() : null;
    const aiAddress = parsed.success ? parsed.data.full_address?.trim() : null;

    const finalName =
      deterministic.customerName ||
      (aiName && aiName.length >= 2 && !normalizeBdPhone(aiName) ? aiName : null);
    const finalPhone =
      deterministic.phone || (aiPhoneRaw ? normalizeBdPhone(aiPhoneRaw) : null);
    const finalAddress =
      deterministic.fullAddress ||
      (aiAddress && aiAddress.length >= 4 ? aiAddress : null);

    const missingFields = buildMissingFieldsList(
      finalName,
      finalPhone,
      finalAddress,
    );

    return {
      customerName: finalName,
      phone: finalPhone,
      fullAddress: finalAddress,
      allThreePresent: missingFields.length === 0,
      missingFields,
      model: result.model,
    };
  } catch {
    const missing = buildMissingFieldsList(
      deterministic.customerName,
      deterministic.phone,
      deterministic.fullAddress,
    );
    return {
      customerName: deterministic.customerName,
      phone: deterministic.phone,
      fullAddress: deterministic.fullAddress,
      allThreePresent: missing.length === 0,
      missingFields: missing,
      model: null,
    };
  }
}

export function buildMissingOrderFieldsReply(
  missingFields: OrderDetailField[],
): string {
  const hasName = missingFields.includes("name");
  const hasPhone = missingFields.includes("phone");
  const hasAddress = missingFields.includes("address");

  if (hasName && !hasPhone && !hasAddress) {
    return "আপনার মোবাইল নম্বর ও ঠিকানা পেয়েছি, অর্ডারটি কনফার্ম করতে অনুগ্রহ করে আপনার নামটি লিখে দিন।";
  }
  if (!hasName && hasPhone && !hasAddress) {
    return "আপনার নাম ও ঠিকানা পেয়েছি, অর্ডারটি কনফার্ম করতে অনুগ্রহ করে আপনার সচল ১১ ডিজিটের মোবাইল নাম্বারটি দিন।";
  }
  if (!hasName && !hasPhone && hasAddress) {
    return "আপনার নাম ও মোবাইল নাম্বার পেয়েছি, অর্ডারটি কনফার্ম করতে আপনার সম্পূর্ণ ডেলিভারি ঠিকানাটি দিন (জেলা, থানা ও এলাকা)।";
  }
  if (hasName && hasAddress && !hasPhone) {
    return "মোবাইল নাম্বারটি পেয়েছি, অর্ডারটি কনফার্ম করতে অনুগ্রহ করে আপনার নাম ও সম্পূর্ণ ঠিকানাটি লিখে দিন।";
  }
  if (hasPhone && hasAddress && !hasName) {
    return "নাম পেয়েছি, অর্ডারটি কনফার্ম করতে অনুগ্রহ করে আপনার সচল মোবাইল নাম্বার ও সম্পূর্ণ ঠিকানাটি দিন।";
  }
  if (hasName && hasPhone && !hasAddress) {
    return "ঠিকানাটি পেয়েছি, অর্ডারটি কনফার্ম করতে অনুগ্রহ করে আপনার নাম ও সচল মোবাইল নাম্বারটি দিন।";
  }
  return "অর্ডারটি কনফার্ম করতে অনুগ্রহ করে আপনার নাম, সচল মোবাইল নাম্বার ও সম্পূর্ণ ঠিকানাটি দিন।";
}

export async function detectConfirmedWhatsAppOrder(
  params: DetectOrderParams,
): Promise<DetectedWhatsAppOrder | null> {
  const res = await detectConfirmedWhatsAppOrderWithMeta(params);
  return res.order;
}

export async function detectConfirmedWhatsAppOrderWithMeta(
  params: DetectOrderParams,
): Promise<{ order: DetectedWhatsAppOrder | null; model: string | null }> {
  const {
    messages,
    customerNameHint,
    availableProducts,
    apiKey,
    fetchFn,
  } = params;

  if (!apiKey || messages.length === 0 || availableProducts.length === 0) {
    return { order: null, model: null };
  }

  const buildTranscript = (maxCount: number) =>
    messages
      .slice(-maxCount)
      .map(
        (msg) =>
          `${msg.direction === "inbound" ? "Customer" : "Admin"}: ${msg.body}`,
      )
      .join("\n");

  const productsCatalog = availableProducts
    .map(
      (p) =>
        `- slug: "${p.slug}", name: "${p.name}", price: ${p.offer_price} BDT, max_qty: ${p.max_qty}`,
    )
    .join("\n");

  const instructionBlock = [
    "You extract verified Cash-on-Delivery (COD) orders from AYAT Hearing Care (AYAT Premium Hearing Aid) WhatsApp chats in Bangla, Banglish, or English.",
    "Return ONLY valid JSON matching this schema:",
    '{"confirmed": boolean, "customer_name": string|null, "phone": string|null, "full_address": string|null, "product_slug": string|null, "quantity": number|null, "note": string|null}',
    "",
    "Strict confirmation & completeness rules (Step 5 Gate):",
    "1. Set confirmed=true ONLY when the customer explicitly confirms placing the order (e.g., 'হ্যাঁ', 'জি', 'হ্যাঁ নিশ্চিত করুন', 'অর্ডার কনফার্ম করুন', 'confirm', 'yes', 'ok', 'ওকে', 'পাঠিয়ে দিন').",
    "2. If the customer only shared their name, phone, or delivery address without an explicit order confirmation (or before answering 'আপনার অর্ডারটি কি নিশ্চিত করবেন?'), set confirmed=false so the order summary can be shown first.",
    "3. customer_name (>= 2 chars), phone (valid Bangladeshi 11-digit 013-019), and full_address (including District/Upazila/Area) MUST ALL be explicitly provided by the customer.",
    "4. NEVER invent, guess, or reuse the WhatsApp sender ID unless the customer explicitly typed or confirmed their active mobile number in chat.",
    "5. Pick product_slug from the catalog below; default to the first active product when ordering AYAT Premium Hearing Aid.",
    "",
    "Available products:",
    productsCatalog,
    customerNameHint
      ? `WhatsApp profile name hint (only use if customer didn't give a different name): ${customerNameHint}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = `Conversation transcript:\n${buildTranscript(20)}`;
  const gemmaPrompt = `${instructionBlock}\n\nConversation transcript (last 6 messages):\n${buildTranscript(6)}`;

  try {
    const result = await callGeminiWithFallback({
      apiKey,
      systemInstruction: instructionBlock,
      prompt: userPrompt,
      gemmaPrompt,
      temperature: 0,
      responseMimeType: "application/json",
      timeoutMs: 6_000,
      fetchFn,
    });

    if (!result.ok) {
      return { order: null, model: null };
    }

    const stripped = result.text
      .replace(/^```json\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const jsonMatch = stripped.match(/\{[\s\S]*\}/);
    const cleanedText = jsonMatch ? jsonMatch[0] : stripped;

    const parsedJson = JSON.parse(cleanedText) as unknown;
    const parsed = geminiDetectionSchema.safeParse(parsedJson);
    if (!parsed.success || !parsed.data.confirmed) {
      return { order: null, model: result.model };
    }

    const customerName = parsed.data.customer_name?.trim() ?? "";
    const fullAddress = parsed.data.full_address?.trim() ?? "";
    const normalizedPhone = parsed.data.phone
      ? normalizeBdPhone(parsed.data.phone)
      : null;

    if (
      customerName.length < 2 ||
      !normalizedPhone ||
      fullAddress.length < 4
    ) {
      return { order: null, model: result.model };
    }

    const matchedProduct =
      availableProducts.find((p) => p.slug === parsed.data.product_slug) ??
      availableProducts[0];

    if (!matchedProduct) {
      return { order: null, model: result.model };
    }

    const quantity = Math.min(
      Math.max(parsed.data.quantity ?? 1, 1),
      Math.min(matchedProduct.max_qty, 10),
    );

    return {
      order: {
        customerName,
        phone: normalizedPhone,
        fullAddress,
        productSlug: matchedProduct.slug,
        quantity,
        note: parsed.data.note?.trim()
          ? parsed.data.note.trim().slice(0, 400)
          : null,
      },
      model: result.model,
    };
  } catch (error) {
    console.error("[whatsapp-ai-detector] Detection skipped due to error:", error);
    return { order: null, model: null };
  }
}
