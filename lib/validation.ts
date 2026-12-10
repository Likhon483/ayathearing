import { z } from "zod";
import {
  ORDER_STATUS_VALUES,
  WHATSAPP_CONVERSATION_STATUS_VALUES,
} from "@/db/schema";

const BANGLA_TO_ASCII: Record<string, string> = {
  "০": "0",
  "১": "1",
  "২": "2",
  "৩": "3",
  "৪": "4",
  "৫": "5",
  "৬": "6",
  "৭": "7",
  "৮": "8",
  "৯": "9",
};

export function normalizeAsciiDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BANGLA_TO_ASCII[ch] ?? ch);
}

/**
 * Normalizes Bangladeshi mobile numbers to `01XXXXXXXXX` (11 digits).
 * Accepts `01[3-9]\d{8}`, `+8801[3-9]\d{8}`, `8801[3-9]\d{8}`, or `008801[3-9]\d{8}`
 * with optional spaces/dashes and Bengali digits.
 */
export function normalizeBdPhone(rawPhone: string): string | null {
  const ascii = normalizeAsciiDigits(rawPhone).replace(/[\s\-().]/g, "");
  let candidate = ascii;

  if (candidate.startsWith("+880")) {
    candidate = `0${candidate.slice(4)}`;
  } else if (candidate.startsWith("00880")) {
    candidate = `0${candidate.slice(5)}`;
  } else if (candidate.startsWith("880") && candidate.length === 13) {
    candidate = `0${candidate.slice(3)}`;
  }

  if (/^01[3-9]\d{8}$/.test(candidate)) {
    return candidate;
  }
  return null;
}

/**
 * Converts `01XXXXXXXXX` to `8801XXXXXXXXX` for Meta Conversions API SHA-256 hashing.
 */
export function toMetaBdPhone(normalizedLocalPhone: string): string {
  const cleaned = normalizeBdPhone(normalizedLocalPhone);
  if (!cleaned) {
    const digits = normalizeAsciiDigits(normalizedLocalPhone).replace(/\D/g, "");
    return digits.startsWith("880") ? digits : `88${digits}`;
  }
  return `88${cleaned}`;
}

/**
 * Normalizes a WhatsApp Cloud API sender/recipient ID to `8801XXXXXXXXX` for BD mobile numbers,
 * or stripped digits for non-BD numbers. Returns null if empty.
 */
export function normalizeWaPhone(rawPhone: string): string | null {
  const bdLocal = normalizeBdPhone(rawPhone);
  if (bdLocal) {
    return `88${bdLocal}`;
  }
  const digits = normalizeAsciiDigits(rawPhone).replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 20 ? digits : null;
}

const nullableTrimmedString = (maxLen: number) =>
  z
    .preprocess((val) => {
      if (typeof val !== "string") return null;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    }, z.string().max(maxLen).nullable())
    .optional()
    .default(null);

export const createOrderSchema = z.object({
  product_slug: z
    .string()
    .trim()
    .min(1, "পণ্য নির্বাচন করুন।")
    .max(120)
    .regex(/^[a-z0-9-]+$/i, "অবৈধ প্রোডাক্ট স্লাগ।"),
  customer_name: z
    .string()
    .trim()
    .min(2, "অনুগ্রহ করে আপনার পূর্ণ নাম লিখুন (কমপক্ষে ২ অক্ষর)।")
    .max(160, "নাম ১৬০ অক্ষরের বেশি হতে পারবে না।"),
  phone: z
    .string()
    .trim()
    .min(11, "সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।")
    .max(24)
    .refine((val) => normalizeBdPhone(val) !== null, {
      message: "সঠিক বাংলাদেশি মোবাইল নম্বর দিন (013–019 দিয়ে শুরু ১১ সংখ্যা)।",
    }),
  district: z
    .preprocess((val) => (val == null ? "" : String(val)), z.string().trim().max(100))
    .optional()
    .default(""),
  upazila: z
    .preprocess((val) => (val == null ? "" : String(val)), z.string().trim().max(100))
    .optional()
    .default(""),
  full_address: z
    .string()
    .trim()
    .min(4, "অনুগ্রহ করে সম্পূর্ণ ঠিকানা লিখুন।")
    .max(1000),
  quantity: z
    .preprocess(
      (val) => (val === undefined || val === null || val === "" ? 1 : val),
      z.coerce
        .number()
        .int("পরিমাণ পূর্ণসংখ্যা হতে হবে।")
        .min(1, "পরিমাণ কমপক্ষে ১ হতে হবে।")
        .max(10, "পরিমাণ অনুমোদিত সীমার চেয়ে বেশি।"),
    )
    .optional()
    .default(1),
  note: z.string().trim().max(500).optional().nullable(),
  idempotency_key: z.string().trim().min(8).max(128).optional(),
  event_id: z.string().trim().min(8).max(128).optional(),
  fbp: nullableTrimmedString(255),
  fbc: nullableTrimmedString(255),
  fbclid: nullableTrimmedString(255),
  campaign_id: nullableTrimmedString(100),
  adset_id: nullableTrimmedString(100),
  ad_id: nullableTrimmedString(100),
  utm_source: nullableTrimmedString(100),
  utm_medium: nullableTrimmedString(100),
  event_source_url: z.string().trim().max(2048).optional().nullable(),
  honeypot: z.string().optional().nullable(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const createAdminOrderSchema = z.object({
  product_slug: z.string().trim().min(1, "Please select a product.").max(120),
  customer_name: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(160),
  phone: z
    .string()
    .trim()
    .min(11, "Enter a valid 11-digit Bangladeshi mobile number.")
    .max(24)
    .refine((val) => normalizeBdPhone(val) !== null, {
      message: "Enter a valid Bangladeshi mobile number (starts with 013–019).",
    }),
  full_address: z
    .string()
    .trim()
    .min(4, "Full delivery address is required.")
    .max(1000),
  district: z
    .preprocess((val) => (val == null ? "" : String(val)), z.string().trim().max(100))
    .optional()
    .default(""),
  upazila: z
    .preprocess((val) => (val == null ? "" : String(val)), z.string().trim().max(100))
    .optional()
    .default(""),
  quantity: z.coerce
    .number()
    .int("Quantity must be an integer.")
    .min(1, "Quantity must be at least 1.")
    .max(10, "Quantity cannot exceed 10.")
    .default(1),
  delivery_charge: z
    .preprocess(
      (val) => (val === undefined || val === null || val === "" ? undefined : val),
      z.coerce.number().int().min(0).max(50_000).optional(),
    ),
  discount_amount: z
    .preprocess(
      (val) => (val === undefined || val === null || val === "" ? 0 : val),
      z.coerce.number().int().min(0).max(500_000),
    )
    .optional()
    .default(0),
  note: nullableTrimmedString(500),
  order_source: z.enum(["whatsapp", "manual"]).default("whatsapp"),
  status: z.enum(["placed", "confirmed", "cancelled"]).default("placed"),
  ctwa_clid: nullableTrimmedString(255),
  fbclid: nullableTrimmedString(255),
  fbc: nullableTrimmedString(255),
  fbp: nullableTrimmedString(255),
  campaign_id: nullableTrimmedString(100),
  adset_id: nullableTrimmedString(100),
  ad_id: nullableTrimmedString(100),
  utm_source: nullableTrimmedString(100),
  utm_medium: nullableTrimmedString(100),
});

export type CreateAdminOrderInput = z.infer<typeof createAdminOrderSchema>;

export const adminLoginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(ORDER_STATUS_VALUES),
  note: z.string().trim().max(500).optional().nullable(),
});

export const productUpsertSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, "Slug must be at least 2 characters.")
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug may only contain lowercase letters, numbers, and hyphens."),
  name: z.string().trim().min(2, "Product name is required.").max(255),
  subtitle: z.string().trim().min(2, "Subtitle is required.").max(1000),
  offer_price: z.coerce.number().int().min(1, "Offer price must be at least 1 BDT."),
  regular_price: z.coerce.number().int().min(1, "Regular price must be at least 1 BDT."),
  delivery_charge: z.coerce.number().int().min(0, "Delivery charge cannot be negative."),
  warranty_text: z.string().trim().min(2, "Warranty text is required.").max(255),
  delivery_time_text: z.string().trim().min(2, "Delivery time text is required.").max(255),
  max_qty: z.coerce.number().int().min(1).max(50),
  is_active: z.boolean(),
});

export const productUpdateSchema = productUpsertSchema.partial().refine(
  (data) => Object.keys(data).length > 0,
  { message: "At least one field must be provided for update." },
);

export const updateAdminProfileSchema = z.object({
  name: z.string().trim().min(2, "Display name must be at least 2 characters.").max(120),
});

export const changeAdminPasswordSchema = z.object({
  current_password: z.string().min(1, "Current password is required."),
  new_password: z
    .string()
    .min(8, "New password must be at least 8 characters.")
    .max(128),
});

export const whatsappReplySchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Message cannot be empty.")
    .max(4096, "Message cannot exceed 4096 characters."),
});

export const whatsappConversationPatchSchema = z
  .object({
    status: z.enum(WHATSAPP_CONVERSATION_STATUS_VALUES).optional(),
    auto_order_id: z.coerce.number().int().positive().nullable().optional(),
    customer_name: nullableTrimmedString(160),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one update field is required.",
  });
