import { z } from "zod";
import { normalizeBdPhone } from "@/lib/validation";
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

const geminiDetectionSchema = z.object({
  confirmed: z.boolean(),
  customer_name: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  full_address: z.string().nullable().optional(),
  product_slug: z.string().nullable().optional(),
  quantity: z.coerce.number().int().min(1).max(10).nullable().optional(),
  note: z.string().nullable().optional(),
});

export interface DetectOrderParams {
  messages: TranscriptMessageItem[];
  customerNameHint: string | null;
  waPhone: string;
  availableProducts: ActiveProductSummary[];
  apiKey: string;
  fetchFn?: typeof fetch;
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

    // Require all 3 complete delivery fields before creating an automatic order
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
