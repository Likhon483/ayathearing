import { z } from "zod";
import { ORDER_STATUS_VALUES } from "@/db/schema";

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
  fbp: z.string().trim().max(255).optional().nullable(),
  fbc: z.string().trim().max(255).optional().nullable(),
  event_source_url: z.string().trim().max(2048).optional().nullable(),
  honeypot: z.string().optional().nullable(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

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
