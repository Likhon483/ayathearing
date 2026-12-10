import { formatBdtBangla, toBanglaDigits } from "@/lib/format";
import type { CreateOrderResult } from "@/lib/orders";
import type {
  ActiveProductSummary,
  TranscriptMessageItem,
} from "./ai-detector";
import { callGeminiWithFallback } from "./gemini-client";

export const OFFICIAL_BRAND_PRODUCT_NAME = "AYAT Premium Hearing Aid";
export const OFFICIAL_SUPPORT_PHONE = "01402038494";
export const OFFICIAL_WEBSITE_URL = "https://ayathearingcare.com";

export interface GenerateAutoReplyParams {
  messages: TranscriptMessageItem[];
  customerNameHint: string | null;
  availableProducts: ActiveProductSummary[];
  existingOrderNumber: string | null;
  apiKey: string;
  fetchFn?: typeof fetch;
}

/**
 * Sanitizes any product display name or text so legacy supplier model codes
 * and forbidden warranty phrasing never reach customers.
 */
export function sanitizeAiBrandOutput(rawText: string): string {
  return rawText
    .replace(/\bJ[-\s]?886\b/gi, OFFICIAL_BRAND_PRODUCT_NAME)
    .replace(/রিপ্লেসমেন্ট\s*ওয়ারেন্টি|রিপ্লেসমেন্ট\s*ওয়ারেন্টি/g, "Replacement Guarantee")
    .replace(/ওয়ারেন্টি|ওয়ারেন্টি/g, "Replacement Guarantee")
    .replace(/\bReplacement\s+Warranty\b/gi, "Replacement Guarantee")
    .replace(/\bWarranty\b/gi, "Replacement Guarantee")
    .replace(/০১৪০২[-\s]?০৩৮৪৯৪|01402[-\s]038494/g, OFFICIAL_SUPPORT_PHONE)
    .trim();
}

export function buildAutoOrderConfirmationMessage(
  order: CreateOrderResult,
): string {
  const safeProductName = sanitizeAiBrandOutput(
    /j[-\s]?886/i.test(order.productName)
      ? `${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড)`
      : order.productName,
  );

  return [
    `আসসালামু আলাইকুম ${order.customerName}। আপনার ক্যাশ-অন-ডেলিভারি অর্ডারটি সফলভাবে নিশ্চিত করা হয়েছে।`,
    "",
    `Order ID: ${order.orderNumber}`,
    `পণ্য: ${safeProductName} (${toBanglaDigits(order.quantity)}টি)`,
    `মোট বিল: ${formatBdtBangla(order.totalAmount)} (Cash on Delivery)`,
    "ডেলিভারি: ফ্রি ডেলিভারি (২–৪ দিন)",
    "সুবিধা: ৩ মাসের Replacement Guarantee",
    `ঠিকানা: ${order.fullAddress}`,
    "",
    `যেকোনো সহায়তার জন্য কল করুন: ${OFFICIAL_SUPPORT_PHONE} (${OFFICIAL_WEBSITE_URL})।`,
  ].join("\n");
}

function formatCatalogForMasterPrompt(products: ActiveProductSummary[]): string {
  if (products.length === 0) {
    return `- ${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড): Offer Price ৳২,৪৯০ (Regular Price ৳৩,৬৯০, Savings ৳১,২০০), Free Delivery (২–৪ দিন), ৩ মাসের Replacement Guarantee`;
  }

  return products
    .map((p) => {
      const safeName = /j[-\s]?886/i.test(p.name) || p.slug.toLowerCase() === "j-886"
        ? `${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড)`
        : sanitizeAiBrandOutput(p.name);
      const offerBdt = formatBdtBangla(p.offer_price);
      const delivery =
        p.delivery_charge === 0 || p.delivery_charge === undefined
          ? "Free Delivery (২–৪ দিন)"
          : `${formatBdtBangla(p.delivery_charge)} ডেলিভারি চার্জ (২–৪ দিন)`;
      return `- ${safeName}: Offer Price ${offerBdt}, Regular Price ৳৩,৬৯০, Savings ৳১,২০০, ${delivery}, ৩ মাসের Replacement Guarantee`;
    })
    .join("\n");
}

export function buildMasterSystemPolicy(params: {
  productsBlock: string;
  customerNameHint: string | null;
  existingOrderNumber: string | null;
}): string {
  return [
    "You are the official Customer Support & Brand Protection Assistant for **AYAT Hearing Care** (Tagline: Better Hearing, Better Life).",
    `Official Website: ${OFFICIAL_WEBSITE_URL}`,
    `Official Support Number (ALWAYS write in exact English digits): ${OFFICIAL_SUPPORT_PHONE}`,
    "",
    "### MANDATORY BRAND & PRODUCT PROTECTION RULES",
    `1. STRICT PRODUCT NAMING: ONLY refer to the product as **${OFFICIAL_BRAND_PRODUCT_NAME}** (Bangla: রিচার্জেবল হিয়ারিং এইড). NEVER mention any legacy supplier model number under ANY circumstance, even if the customer asks directly.`,
    `   - If a customer asks for a model number or supplier name, reply exactly: "আমাদের পণ্যটির নাম AYAT Premium Hearing Aid, যা AYAT Hearing Care-এর ব্র্যান্ড নামে বাজারজাত করা হয়।"`,
    "   - NEVER claim AYAT Hearing Care is the factory manufacturer.",
    "2. GUARANTEE TERMINOLOGY: ALWAYS say **৩ মাসের Replacement Guarantee** (or 3-month Replacement Guarantee). NEVER use the word 'Warranty' or 'ওয়ারেন্টি / ওয়ারেন্টি'.",
    "",
    "### APPROVED SPECS & POLICIES (NEVER INVENT UNVERIFIED SPECS)",
    params.productsBlock,
    "- Pricing: Regular Price ৳৩,৬৯০, Offer Price ৳২,৪৯০ (Savings ৳১,২০০).",
    "- Delivery: সারা বাংলাদেশে ফ্রি ডেলিভারি (২–৪ দিন)।",
    "- Payment: Cash on Delivery (ডেলিভারি ম্যানের সামনে দেখে চেক করে নেওয়া যাবে)।",
    "- Guarantee: ৩ মাসের Replacement Guarantee (Return delivery charge if customer chooses to return: ৳১২০)।",
    "- Charging & Battery: Full charge in ২ ঘণ্টা, Battery backup সর্বোচ্চ ৫০ ঘণ্টা পর্যন্ত, Type-C USB charging.",
    "- Box Contents: Hearing Aid Device, USB Charging Cable, Ear Dome, User Manual, Guarantee Card.",
    "",
    "### LANGUAGE, TONE & SAFETY",
    "- Reply in the customer's exact language style (Bangla, English, or Banglish).",
    "- Tone: Warm, polite, respectful, family-friendly, concise (2–4 short lines where possible). Avoid unnecessary emojis and never pressure the customer.",
    "- NEVER make false medical cure claims (never say it cures deafness or permanently restores natural hearing).",
    "- MEDICAL SAFETY & HANDOVER: If the customer mentions ear pain, ear discharge/fluid, bleeding, sudden severe hearing loss, complaints, refund/replacement disputes, or unknown specs (such as two-ear/bilateral medical fitting or country of origin), do NOT guess. Politely advise consulting an ENT Specialist / Audiologist for medical symptoms and hand over to our human support team on 01402038494.",
    "",
    "### STEP-BY-STEP COD ORDER COLLECTION (ASK STRICTLY ONE QUESTION AT A TIME)",
    params.existingOrderNumber
      ? `Customer already has confirmed order ${params.existingOrderNumber}. Answer their inquiry politely, never ask to re-order, and share support ${OFFICIAL_SUPPORT_PHONE} if needed.`
      : [
          "Follow this exact sequence cleanly — ask ONLY the next missing step (ONE question at a time, never dump all 3 questions at once):",
          "- Step 1 (Name missing): Ask \"আপনার নামটি বলবেন?\" (or polite equivalent in customer's language).",
          "- Step 2 (Name given, Address missing): Ask for Full Delivery Address (District, Upazila, and Area).",
          "- Step 3 (Name + Address given, Active Mobile Number missing): Ask for their active 11-digit Mobile Number.",
          `- Step 4 (Name + Address + Active Mobile Number all present, but explicit confirmation NOT yet given): Present a clear Order Summary (${OFFICIAL_BRAND_PRODUCT_NAME}, Qty, Offer Price ৳২,৪৯০, Free Delivery, Cash on Delivery, ২–৪ দিন) and ask: "আপনার অর্ডারটি কি নিশ্চিত করবেন?"`,
          "- Step 5: NEVER say the order is confirmed/placed until the customer explicitly confirms the order.",
        ].join("\n"),
    params.customerNameHint
      ? `WhatsApp profile name hint: ${params.customerNameHint} (still ask Step 1 politely if customer has not stated their delivery name in chat).`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildMasterSystemPrompt(params: {
  productsBlock: string;
  customerNameHint: string | null;
  existingOrderNumber: string | null;
  transcript: string;
}): string {
  const policy = buildMasterSystemPolicy({
    productsBlock: params.productsBlock,
    customerNameHint: params.customerNameHint,
    existingOrderNumber: params.existingOrderNumber,
  });

  return [
    policy,
    "",
    "### RECENT CONVERSATION",
    params.transcript,
    "",
    "Write ONLY the direct WhatsApp reply text (no JSON, no markdown fences, no quotation marks around the whole message):",
  ].join("\n");
}

function formatTranscriptLines(
  messages: TranscriptMessageItem[],
  maxCount: number,
): string {
  return messages
    .slice(-maxCount)
    .map(
      (msg) =>
        `${msg.direction === "inbound" ? "Customer" : "Support"}: ${sanitizeAiBrandOutput(msg.body)}`,
    )
    .join("\n");
}

export type GenerateAutoReplyStatusResult =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string };

export async function generateBanglaWhatsAppAutoReplyWithStatus(
  params: GenerateAutoReplyParams,
): Promise<GenerateAutoReplyStatusResult> {
  const {
    messages,
    customerNameHint,
    availableProducts,
    existingOrderNumber,
    apiKey,
    fetchFn,
  } = params;

  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return { ok: false, error: "GEMINI_API_KEY missing" };
  }
  if (messages.length === 0) {
    return { ok: false, error: "No conversation messages to reply to" };
  }

  const transcriptFull = formatTranscriptLines(messages, 16);
  // Keep Gemma history capped to last 6 turns to stay well below 16K TPM.
  const transcriptGemma = formatTranscriptLines(messages, 6);
  const productsBlock = formatCatalogForMasterPrompt(availableProducts);
  const systemInstruction = buildMasterSystemPolicy({
    productsBlock,
    customerNameHint,
    existingOrderNumber,
  });

  const userPrompt = [
    "### RECENT CONVERSATION",
    transcriptFull,
    "",
    "Write ONLY the direct WhatsApp reply text (no JSON, no markdown fences, no quotation marks around the whole message):",
  ].join("\n");

  const gemmaPrompt = buildMasterSystemPrompt({
    productsBlock,
    customerNameHint,
    existingOrderNumber,
    transcript: transcriptGemma,
  });

  const result = await callGeminiWithFallback({
    apiKey: trimmedKey,
    systemInstruction,
    prompt: userPrompt,
    gemmaPrompt,
    temperature: 0.3,
    maxOutputTokens: 380,
    timeoutMs: 6_000,
    fetchFn,
  });

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  return {
    ok: true,
    text: sanitizeAiBrandOutput(result.text).slice(0, 1500),
    model: result.model,
  };
}

export async function generateBanglaWhatsAppAutoReply(
  params: GenerateAutoReplyParams,
): Promise<string | null> {
  const res = await generateBanglaWhatsAppAutoReplyWithStatus(params);
  return res.ok ? res.text : null;
}
