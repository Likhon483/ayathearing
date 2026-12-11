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

export const FUNNEL_STAGE_1_WELCOME = [
  "আমাদের ইনবক্স করার জন্য ধন্যবাদ। ❤️",
  "",
  "Hearing Aid-টি নিজের জন্য নাকি পরিবারের কারো জন্য নিতে চাচ্ছেন?",
].join("\n");

export const FUNNEL_STAGE_2_PROBLEM_SELF = [
  "বুঝতে পারছি। সাধারণত কী ধরনের সমস্যা অনুভব করেন?",
  "",
  "* কথা ঠিকমতো শুনতে পান না?",
  "* দূরের কথা অস্পষ্ট লাগে?",
  "* টিভি বা মোবাইলের শব্দ বেশি বাড়িয়ে শুনতে হয়?",
].join("\n");

export const FUNNEL_STAGE_2_PROBLEM_FAMILY = [
  "বুঝতে পারছি। উনি সাধারণত কী ধরনের সমস্যা অনুভব করেন?",
  "",
  "* কথা ঠিকমতো শুনতে পান না?",
  "* দূরের কথা অস্পষ্ট লাগে?",
  "* টিভি বা মোবাইলের শব্দ বেশি বাড়িয়ে শুনতে হয়?",
].join("\n");

export function buildFunnelStage3Presentation(
  recipient: "self" | "family",
): string {
  const pronounOpening =
    recipient === "family"
      ? "উনার সমস্যার কথা বুঝতে পারছি। ❤️\n\nউনার জন্য আমাদের AYAT Premium Hearing Aid সম্পর্কে জানাতে চাই।"
      : "আপনার সমস্যার কথা বুঝতে পারছি। ❤️\n\nআপনার জন্য আমাদের AYAT Premium Hearing Aid সম্পর্কে জানাতে চাই।";

  return [
    pronounOpening,
    "",
    "এটির কিছু বিশেষ সুবিধা:",
    "",
    "* সহজে ব্যবহারযোগ্য ও হালকা ডিজাইন।",
    "* নিজের প্রয়োজন অনুযায়ী ভলিউম বাড়ানো-কমানোর সুবিধা।",
    "* মাত্র ২ ঘণ্টায় ফুল চার্জ।",
    "* একবার চার্জে সর্বোচ্চ ৫০ ঘণ্টা পর্যন্ত ব্যাকআপ।",
    "* ৩ মাসের Replacement Guarantee।",
    "",
    "বিশেষ অফার মূল্য: ২,৪৯০ টাকা।",
    "সারা বাংলাদেশে ডেলিভারি সম্পূর্ণ ফ্রি। 🚚",
    "",
    "আপনি কি পণ্যটি সম্পর্কে আরও কিছু জানতে চান, নাকি অর্ডার করতে আগ্রহী?",
  ].join("\n");
}

export const FUNNEL_STAGE_4_COLLECT_ORDER = [
  "ধন্যবাদ! ❤️",
  "",
  "অর্ডারটি কনফার্ম করতে নিচের তথ্যগুলো দিন:",
  "",
  "* আপনার নাম:",
  "* মোবাইল নম্বর:",
  "* সম্পূর্ণ ডেলিভারি ঠিকানা:",
  "",
  "পণ্য হাতে পেয়ে মূল্য পরিশোধ করতে পারবেন।",
].join("\n");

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
  /কীভাবে\s*অর্ডার|কিভাবে\s*অর্ডার/i,
  /\bhow\s*to\s*order\b|\border\s*korbo\b/i,
];

export function isFullProductCardIntent(latestCustomerText: string): boolean {
  const trimmed = latestCustomerText.trim();
  if (!trimmed) return false;
  return FULL_CARD_PATTERNS.some((pattern) => pattern.test(trimmed));
}

const SPECIFIC_TOPIC_QUESTION_REGEX =
  /দাম|কত|টাকা|প্রাইস|মুল্য|মূল্য|অফার|ডিসকাউন্ট|দাম\s*কম|কমানো|কমান|ছাড়|ছাড়|\bprice\b|ডেলিভারি|কুরিয়ার|কুরিয়ার|কবে\s*পাব|কয়\s*দিন|চার্জ|ফ্রি|\bdelivery\b|ব্যাটারি|ব্যাকআপ|চার্জার|টাইপ[\s-]*সি|type[\s-]*c|ঘণ্টা|ঘন্টা|\bbattery\b|\bcharge\b|গ্যারান্টি|ওয়ারেন্টি|ওয়ারেন্টি|নষ্ট|রিপ্লেস|\bguarantee\b|\bwarranty\b|অরিজিনাল|আসল|নকল|ভালো\s*হবে|কাজ\s*করবে|ব্যথা|পানি|পুঁজ|অপারেশন|ডাক্তার|সার্জন|চশমা|এক\s*কান|দুই\s*কান|বাম|ডান|চেক\s*করে|রিটার্ন|অগ্রিম|বিকাশ|নগদ|ক্যাশ\s*অন|ছবি|ভিডিও|মডেল|কোথাকার|কোন\s*দেশের/i;

const FAMILY_RECIPIENT_REGEX =
  /বাবা|মা(?:য়ের|য়ের|\s*র)?|আব্বু|আম্মু|আব্বা|আম্মা|পিতা|মাতা|দাদা|দাদি|দাদী|নানা|নানি|নানী|শ্বশুর|শাশুড়ি|শাশুড়ি|মুরুব্বি|বয়স্ক|পরিবার(?:ের)?|বাসার|উনার|তাঁর|তার\s*জন্য|\bparents?\b|\bfather\b|\bmother\b|\bdad\b|\bmom\b|\bfamily\b/i;

const SELF_RECIPIENT_REGEX =
  /নিজের(?:\s*জন্য)?|নিজে(?:ই)?\s*(?:ব্যবহার|নিব|নেব|কিনব)|আমার\s*(?:নিজের\s*)?জন্য|\bmyself\b|\bself\b|\bfor\s*me\b/i;

const ORDER_INTEREST_STRONG_REGEX =
  /অর্ডার\s*(?:করতে\s*আগ্রহী|করতে\s*চাই|করব|করবো|দিন|দিতে\s*চাই)|নিতে\s*(?:চাই|আগ্রহী)|নিবো|নিব|কিনতে\s*চাই|কিনব|কনফার্ম\s*করুন|\border\s*(?:korbo|korte\s*chai|now|please)\b|\bwant\s*to\s*order\b/i;

const AFFIRMATIVE_ORDER_SHORT_REGEX =
  /^(?:হ্যাঁ|হ্যা|জি|জ্বি|জী|অবশ্যই|ঠিক\s*আছে|ওকে|ok|okay|yes|yeah|sure|আগ্রহী|অর্ডার)\s*[!।.]*$/i;

const MORE_INFO_REQUEST_REGEX =
  /আরও.*জানতে|আরো.*জানতে|কিছু.*জানতে|\bmore\s*info\b/i;

export interface ConsultativeFunnelMatch {
  reply: string;
  stage:
    | "funnel-stage-1"
    | "funnel-stage-2-self"
    | "funnel-stage-2-family"
    | "funnel-stage-3"
    | "funnel-stage-4";
}

function inferFunnelRecipient(
  messages: TranscriptMessageItem[],
): "self" | "family" {
  const familyUsedInPrompt = messages.some(
    (m) =>
      m.direction === "outbound" && /উনি সাধারণত কী ধরনের সমস্যা/.test(m.body),
  );
  if (familyUsedInPrompt) return "family";

  const selfUsedInPrompt = messages.some(
    (m) =>
      m.direction === "outbound" &&
      /বুঝতে পারছি। সাধারণত কী ধরনের সমস্যা/.test(m.body),
  );
  if (selfUsedInPrompt) return "self";

  const inboundTexts = messages
    .filter((m) => m.direction === "inbound")
    .map((m) => m.body)
    .join(" ");

  return FAMILY_RECIPIENT_REGEX.test(inboundTexts) ? "family" : "self";
}

/**
 * Deterministic 4-step consultative sales funnel router.
 * Returns null whenever the customer asks a specific objection/product question
 * or needs custom Gemini Q&A (including Direct-Intent Shortcut answers).
 */
export function detectConsultativeFunnelReply(
  messages: TranscriptMessageItem[],
  latestInboundText: string,
  existingOrderNumber: string | null,
): ConsultativeFunnelMatch | null {
  if (existingOrderNumber) return null;

  const trimmed = latestInboundText.trim();
  if (!trimmed) return null;

  // Keep explicit how-to-order questions handled separately unless Stage 3 is active
  const outboundBodies = messages
    .filter((m) => m.direction === "outbound")
    .map((m) => m.body);

  const stage1Sent = outboundBodies.some((b) =>
    /নিজের জন্য নাকি পরিবারের কারো জন্য নিতে চাচ্ছেন/.test(b),
  );
  const stage2Sent = outboundBodies.some((b) =>
    /সাধারণত কী ধরনের সমস্যা অনুভব করেন/.test(b),
  );
  const stage3Sent = outboundBodies.some(
    (b) =>
      /AYAT Premium Hearing Aid সম্পর্কে জানাতে চাই/.test(b) ||
      /আপনি কি পণ্যটি সম্পর্কে আরও কিছু জানতে চান/.test(b),
  );
  const stage4Sent = outboundBodies.some((b) =>
    /অর্ডারটি কনফার্ম করতে নিচের তথ্যগুলো দিন/.test(b),
  );

  // Specific product/objection/medical questions ALWAYS go to Gemini Q&A
  if (SPECIFIC_TOPIC_QUESTION_REGEX.test(trimmed)) {
    return null;
  }

  // Explicit "how to order" before Stage 3 falls back to full card
  if (!stage3Sent && isFullProductCardIntent(trimmed)) {
    return null;
  }

  // Stage 2: Customer states recipient ("নিজের জন্য" or "বাবার জন্য নিতে চাই") before order collection
  if (!stage2Sent && !stage3Sent) {
    if (FAMILY_RECIPIENT_REGEX.test(trimmed)) {
      return {
        reply: FUNNEL_STAGE_2_PROBLEM_FAMILY,
        stage: "funnel-stage-2-family",
      };
    }
    if (SELF_RECIPIENT_REGEX.test(trimmed)) {
      return {
        reply: FUNNEL_STAGE_2_PROBLEM_SELF,
        stage: "funnel-stage-2-self",
      };
    }
  }

  // Stage 4: Customer shows interest in ordering (after Stage 3, or explicit strong intent before Stage 4)
  if (
    !stage4Sent &&
    !MORE_INFO_REQUEST_REGEX.test(trimmed) &&
    (ORDER_INTEREST_STRONG_REGEX.test(trimmed) ||
      (stage3Sent && AFFIRMATIVE_ORDER_SHORT_REGEX.test(trimmed)))
  ) {
    return {
      reply: FUNNEL_STAGE_4_COLLECT_ORDER,
      stage: "funnel-stage-4",
    };
  }

  // Stage 3: Customer describes hearing issue after Stage 2 problem discovery
  if (stage2Sent && !stage3Sent) {
    const recipient = inferFunnelRecipient(messages);
    return {
      reply: buildFunnelStage3Presentation(recipient),
      stage: "funnel-stage-3",
    };
  }

  // Stage 1: Initial greeting / general inquiry before any outbound message has been sent
  if (
    outboundBodies.length === 0 &&
    !stage1Sent &&
    !stage2Sent &&
    !stage3Sent &&
    !stage4Sent
  ) {
    return {
      reply: FUNNEL_STAGE_1_WELCOME,
      stage: "funnel-stage-1",
    };
  }

  return null;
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
    "### 4-STEP CONSULTATIVE SALES FUNNEL",
    "Guide every customer naturally without being pushy:",
    "- Stage 1 (Welcome & Recipient): On greeting/general inquiry -> thank them and ask if Hearing Aid is for themselves or a family member (নিজের জন্য নাকি পরিবারের কারো জন্য).",
    "- Stage 2 (Problem Discovery): After they share recipient -> empathize and ask what issues they experience (কথা ঠিকমতো শুনতে পান না / দূরের কথা অস্পষ্ট লাগে / টিভি বা মোবাইলের শব্দ বাড়িয়ে শুনতে হয়).",
    "- Stage 3 (Empathetic Presentation): After they share the issue -> present AYAT Premium Hearing Aid benefits (easy lightweight design, adjustable volume, 2-hour full charge, up to 50 hours backup, 3-month Replacement Guarantee, offer price ২,৪৯০ টাকা, Free Delivery) and ask if they want to know more or want to order.",
    "- Stage 4 (Collect Order Info): When customer is ready to order -> ask for Name, Mobile Number, and Full Delivery Address with Cash on Delivery reassurance.",
    `- Stage 5 (Manual Confirmation): Once Name, valid BD Mobile Number, and Full Address are provided, reply exactly: "${EXACT_ORDER_CONFIRMED_REPLY}".`,
    "",
    "### OBJECTION HANDLING, Q&A & DIRECT-INTENT SHORTCUT",
    "1. If the customer asks a specific question/objection (price, battery, delivery, guarantee, original quality, usage): answer ONLY their exact question in 1–2 concise, warm Bangla sentences with empathy and honesty.",
    "2. NEVER append pushy CTAs like 'অর্ডার করতে আপনার নাম...' or 'কল করুন 01402038494' to general Q&A replies.",
    "3. DIRECT-INTENT SHORTCUT: If in Message 1 the customer asks a direct question (e.g., 'দাম কত?' or 'ছবি দিন'), answer that question clearly FIRST, then gently invite them into the funnel (asking if it is for themselves or a family member).",
    "4. EXPLICIT HOW-TO-ORDER CARD: Only if the customer explicitly asks how to order without funnel context, you may show:",
    EXACT_PRODUCT_ORDER_CARD,
    "",
    "### MANUAL ORDER COLLECTION",
    params.existingOrderNumber
      ? `Customer already has order ${params.existingOrderNumber}. Answer questions briefly and share 01402038494 if needed.`
      : `If customer has shared partial contact details, ask briefly ONLY for the missing field(s) among Name, Mobile Number, Full Delivery Address. When all 3 details are provided, reply exactly: "${EXACT_ORDER_CONFIRMED_REPLY}".`,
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
    maxOutputTokens: 650,
    thinkingBudget: 0,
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
