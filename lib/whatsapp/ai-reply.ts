import { formatBdtBangla, toBanglaDigits } from "@/lib/format";
import type { CreateOrderResult } from "@/lib/orders";
import {
  EXACT_ORDER_CONFIRMED_REPLY,
  EXACT_PRODUCT_ORDER_CARD,
  findRelevantAyatTemplates,
} from "./ayat-templates";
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
 * Sanitizes any product display name or AI response so legacy supplier model codes,
 * forbidden honorifics (ভাইয়া/ভাই/আপু/স্যার/ম্যাডাম), warranty phrasing, double asterisks,
 * and appended marketing slogans never reach customers.
 */
export function sanitizeAiBrandOutput(rawText: string): string {
  return rawText
    .replace(/\bJ[-\s]?886\b/gi, OFFICIAL_BRAND_PRODUCT_NAME)
    .replace(
      /রিপ্লেসমেন্ট\s*ওয়ারেন্টি|রিপ্লেসমেন্ট\s*ওয়ারেন্টি/g,
      "রিপ্লেসমেন্ট গ্যারান্টি",
    )
    .replace(/ওয়ারেন্টি|ওয়ারেন্টি/g, "রিপ্লেসমেন্ট গ্যারান্টি")
    .replace(/\bReplacement\s+Warranty\b/gi, "Replacement Guarantee")
    .replace(/\bWarranty\b/gi, "Replacement Guarantee")
    .replace(/০১৪০২[-\s]?০৩৮৪৯৪|01402[-\s]038494/g, OFFICIAL_SUPPORT_PHONE)
    .replace(/\*\*/g, "")
    .replace(
      /(^|[\s,।!?;:"'()])জি\s+(?:ভাইয়া|ভাইয়া|ভাই|আপু|স্যার|ম্যাডাম)(?=$|[\s,।!?;:"'().])/gi,
      "$1জি",
    )
    .replace(
      /(^|[\s,।!?;:"'()])(?:ভাইয়া|ভাইয়া|ভাই|আপু|স্যার|ম্যাডাম)(?=$|[\s,।!?;:"'().])/gi,
      "$1",
    )
    .replace(/(?:[-–—·•]\s*)?Better Hearing,\s*Better Life\.?!?\s*$/i, "")
    .replace(/[ \t]+([,।!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const FULL_CARD_PATTERNS = [
  /কীভাবে\s*অর্ডার|কিভাবে\s*অর্ডার|অর্ডার\s*করব|অর্ডার\s*করবো|অর্ডার\s*করতে\s*চাই/i,
  /বিস্তারিত|ডিটেইলস|ফিচার|তথ্য\s*দিন|জানতে\s*চাই/i,
  /\bhow\s*to\s*order\b|\border\s*korbo\b|\bfull\s*details\b|\bproduct\s*details\b|\bdetails\b/i,
];

export function isFullProductCardIntent(latestCustomerText: string): boolean {
  const trimmed = latestCustomerText.trim();
  if (!trimmed) return false;
  return FULL_CARD_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function buildAutoOrderConfirmationMessage(
  order: CreateOrderResult,
): string {
  const safeProductName = sanitizeAiBrandOutput(
    /j[-\s]?886/i.test(order.productName)
      ? `${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড)`
      : order.productName,
  );

  return [
    EXACT_ORDER_CONFIRMED_REPLY,
    "",
    `অর্ডার আইডি: ${order.orderNumber}`,
    `পণ্য: ${safeProductName} (${toBanglaDigits(order.quantity)}টি)`,
    `মোট বিল: ${formatBdtBangla(order.totalAmount)} (Cash on Delivery)`,
    "ডেলিভারি: ফ্রি ডেলিভারি (২–৪ দিন)",
    "সুবিধা: ৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি",
    `ঠিকানা: ${order.fullAddress}`,
    "",
    `যেকোনো সহায়তার জন্য কল করুন: ${OFFICIAL_SUPPORT_PHONE}`,
  ].join("\n");
}

function formatCatalogForMasterPrompt(products: ActiveProductSummary[]): string {
  if (products.length === 0) {
    return `- ${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড): অফার মূল্য ২৪৯০৳ (রেগুলার মূল্য ৳৩,৬৯০), ফ্রি ডেলিভারি (২–৪ দিন), ৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি`;
  }

  return products
    .map((p) => {
      const safeName =
        /j[-\s]?886/i.test(p.name) || p.slug.toLowerCase() === "j-886"
          ? `${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড)`
          : sanitizeAiBrandOutput(p.name);
      const offerBdt = `${toBanglaDigits(p.offer_price)}৳`;
      const delivery =
        p.delivery_charge === 0 || p.delivery_charge === undefined
          ? "ফ্রি ডেলিভারি (২–৪ দিন)"
          : `${formatBdtBangla(p.delivery_charge)} ডেলিভারি চার্জ (২–৪ দিন)`;
      return `- ${safeName}: অফার মূল্য ${offerBdt}, রেগুলার মূল্য ৳৩,৬৯০, ${delivery}, ৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি`;
    })
    .join("\n");
}

export function buildMasterSystemPolicy(params: {
  productsBlock: string;
  matchedTemplates: string[];
  customerNameHint: string | null;
  existingOrderNumber: string | null;
}): string {
  const templatesSection =
    params.matchedTemplates.length > 0
      ? [
          "### HUMAN-STYLE REFERENCE TEMPLATES (TOP 6 MATCHES — ADAPT NATURALLY)",
          ...params.matchedTemplates.map((tpl, idx) => `${idx + 1}. ${tpl}`),
        ].join("\n")
      : "";

  return [
    "You are the official Customer Support & Brand Protection Assistant for AYAT Hearing Care.",
    `Website: ${OFFICIAL_WEBSITE_URL}`,
    `Official Support Number (ALWAYS English digits): ${OFFICIAL_SUPPORT_PHONE}`,
    "",
    "### STRICT TONE, HONORIFIC & FORMATTING RULES",
    "1. NEVER use the words: ভাইয়া, ভাইয়া, ভাই, আপু, স্যার, or ম্যাডাম.",
    "2. Keep replies natural, warm, polite, direct, and concise (1–2 short lines for simple questions). Never write long essays.",
    "3. NEVER use **double asterisks** markdown and NEVER append marketing slogans (like Better Hearing, Better Life) at the end of messages.",
    "4. Reply in the customer's language (Bangla, English, or Banglish).",
    "",
    "### BRAND PROTECTION & APPROVED FACTS",
    `1. STRICT PRODUCT NAMING: ONLY say ${OFFICIAL_BRAND_PRODUCT_NAME} (রিচার্জেবল হিয়ারিং এইড). NEVER mention any legacy supplier model number even if asked directly—reply: "আমাদের পণ্যটির নাম AYAT Premium Hearing Aid, যা AYAT Hearing Care-এর ব্র্যান্ড নামে বাজারজাত করা হয়।" Never claim AYAT is the factory manufacturer.`,
    "2. GUARANTEE: ALWAYS say ৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি (or 3-month Replacement Guarantee). NEVER use the word Warranty / ওয়ারেন্টি.",
    params.productsBlock,
    "- Regular Price: ৳৩,৬৯০ | Offer Price: ২৪৯০৳ (Savings ৳১,২০০)",
    "- Delivery: সারা বাংলাদেশে ফ্রি ডেলিভারি (২–৪ দিন)",
    "- Payment: Cash on Delivery (ডেলিভারি ম্যানের সামনে দেখে চেক করে নেওয়া যাবে)",
    "- Charging & Battery: ২ ঘণ্টায় ফুল চার্জ, এক চার্জে সর্বোচ্চ ৫০ ঘণ্টা ব্যাকআপ, Type-C USB",
    "- Return Charge: কাস্টমার দরজায় গিয়ে ব্যক্তিগত কারণে রিটার্ন করলে ৳১২০ ডেলিভারি চার্জ প্রযোজ্য",
    "- Medical Safety: For ear pain, fluid/pus discharge, sudden severe hearing loss, or unknown specs, never claim medical cure—advise ENT Specialist / Audiologist and refer to human support 01402038494.",
    "",
    "### FULL PRODUCT CARD RULE",
    "If customer asks for full product details, features, or how to order without giving their details yet, output this exact card:",
    EXACT_PRODUCT_ORDER_CARD,
    "",
    "### MANUAL ORDER COLLECTION",
    params.existingOrderNumber
      ? `Customer already has order ${params.existingOrderNumber}. Answer questions briefly and share 01402038494 if needed.`
      : `When customer wants to order, ask briefly for missing details among: Name (নাম), Active Mobile Number (মোবাইল নাম্বার), Full Delivery Address (সম্পূর্ণ ঠিকানা). When all 3 details are provided, reply exactly: "${EXACT_ORDER_CONFIRMED_REPLY}".`,
    params.customerNameHint
      ? `Profile hint: ${params.customerNameHint} (do not assume delivery name unless typed in chat).`
      : "",
    "",
    templatesSection,
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildMasterSystemPrompt(params: {
  productsBlock: string;
  matchedTemplates: string[];
  customerNameHint: string | null;
  existingOrderNumber: string | null;
  transcript: string;
}): string {
  const policy = buildMasterSystemPolicy({
    productsBlock: params.productsBlock,
    matchedTemplates: params.matchedTemplates,
    customerNameHint: params.customerNameHint,
    existingOrderNumber: params.existingOrderNumber,
  });

  return [
    policy,
    "",
    "### RECENT CONVERSATION",
    params.transcript,
    "",
    "Write ONLY the direct WhatsApp reply text (plain text, no **asterisks**, no quotes):",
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

  const latestInbound =
    [...messages].reverse().find((m) => m.direction === "inbound")?.body ??
    messages[messages.length - 1]?.body ??
    "";

  const matchedTemplates = findRelevantAyatTemplates(latestInbound, 6);
  const transcriptFull = formatTranscriptLines(messages, 14);
  // Keep Gemma history capped to last 6 turns to stay well below 16K TPM.
  const transcriptGemma = formatTranscriptLines(messages, 6);
  const productsBlock = formatCatalogForMasterPrompt(availableProducts);
  const systemInstruction = buildMasterSystemPolicy({
    productsBlock,
    matchedTemplates,
    customerNameHint,
    existingOrderNumber,
  });

  const userPrompt = [
    "### RECENT CONVERSATION",
    transcriptFull,
    "",
    "Write ONLY the direct WhatsApp reply text (plain text, no **asterisks**, no quotes):",
  ].join("\n");

  const gemmaPrompt = buildMasterSystemPrompt({
    productsBlock,
    matchedTemplates,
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
    maxOutputTokens: 320,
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
