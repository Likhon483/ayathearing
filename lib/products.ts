import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { appSettings, products, type ProductRow } from "@/db/schema";
import { getStoreUrl } from "@/lib/env";
import {
  ensureWhatsAppSchemaReady,
  isMissingSchemaError,
  withWhatsAppSchemaHealing,
} from "@/lib/whatsapp/schema-guard";

export const CANONICAL_PRODUCT_SLUG = "ayat-premium-hearing-aid";
export const CANONICAL_PRODUCT_NAME = "AYAT Premium Hearing Aid";
export const LEGACY_PRODUCT_SLUG = "j-886";

export const DEFAULT_SLIDER_IMAGE_FILENAMES = [
  "product-image-1.webp",
  "product-image-2.webp",
  "product-image-3.webp",
  "product-image-4.webp",
  "product-image-5.webp",
  "product-image-6.webp",
] as const;

export function getDefaultProductGalleryUrls(
  storeUrl = getStoreUrl(),
): string[] {
  const base = storeUrl.replace(/\/+$/, "");
  return DEFAULT_SLIDER_IMAGE_FILENAMES.map(
    (name) => `${base}/images/${name}`,
  );
}

const FLAGSHIP_ALIAS_KEYS = new Set([
  "ayat-premium-hearing-aid",
  "ayat premium hearing aid",
  "j-886",
  "j 886",
  "j886",
]);

export function isFlagshipProductAlias(rawSlugOrName: string): boolean {
  const cleaned = rawSlugOrName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (FLAGSHIP_ALIAS_KEYS.has(cleaned)) return true;
  const hyphenated = cleaned.replace(/\s+/g, "-");
  return FLAGSHIP_ALIAS_KEYS.has(hyphenated);
}

export function resolveCanonicalContentSlug(rawSlugOrName: string): string {
  if (isFlagshipProductAlias(rawSlugOrName)) {
    return rawSlugOrName.trim().toLowerCase() === LEGACY_PRODUCT_SLUG
      ? LEGACY_PRODUCT_SLUG
      : CANONICAL_PRODUCT_SLUG;
  }
  return rawSlugOrName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

export function resolveProductLookupCandidates(rawSlugOrName: string): {
  slugCandidates: string[];
  lowerName: string;
  isFlagshipAlias: boolean;
} {
  const trimmed = rawSlugOrName.trim();
  const lower = trimmed.toLowerCase().replace(/\s+/g, " ");
  const hyphenated = lower.replace(/\s+/g, "-");

  if (isFlagshipProductAlias(trimmed)) {
    return {
      slugCandidates: [CANONICAL_PRODUCT_SLUG, LEGACY_PRODUCT_SLUG],
      lowerName: lower,
      isFlagshipAlias: true,
    };
  }

  const candidates = Array.from(new Set([lower, hyphenated].filter(Boolean)));
  return {
    slugCandidates: candidates,
    lowerName: lower,
    isFlagshipAlias: false,
  };
}

/**
 * Resolves an active product flexibly by canonical slug (`ayat-premium-hearing-aid`),
 * legacy slug (`j-886`), or product display name (`AYAT Premium Hearing Aid`),
 * case-insensitively. Never throws "অবৈধ প্রোডাক্ট স্লাগ।" for valid name/alias variants.
 */
export async function findActiveProductBySlugOrAlias(
  rawSlugOrName: string,
): Promise<ProductRow | null> {
  const { slugCandidates, lowerName, isFlagshipAlias } =
    resolveProductLookupCandidates(rawSlugOrName);

  if (slugCandidates.length === 0 && !lowerName) {
    return null;
  }

  const matched = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.is_active, true),
        slugCandidates.length > 0
          ? sql`(${inArray(products.slug, slugCandidates)} OR LOWER(${products.name}) = ${lowerName})`
          : sql`LOWER(${products.name}) = ${lowerName}`,
      ),
    )
    .orderBy(desc(products.updated_at));

  if (matched.length > 0) {
    const exactCanonical = matched.find(
      (p) => p.slug.toLowerCase() === CANONICAL_PRODUCT_SLUG,
    );
    if (exactCanonical) return exactCanonical;
    const exactName = matched.find(
      (p) => p.name.trim().toLowerCase() === lowerName,
    );
    return exactName ?? matched[0] ?? null;
  }

  // Fallback for legacy MySQL databases where the flagship product name/slug wasn't re-seeded yet
  if (isFlagshipAlias) {
    const activeRows = await db
      .select()
      .from(products)
      .where(eq(products.is_active, true))
      .orderBy(desc(products.updated_at))
      .limit(2);

    const flagshipRow = activeRows.find(
      (p) =>
        isFlagshipProductAlias(p.slug) ||
        p.name.toLowerCase().includes("hearing"),
    );
    return flagshipRow ?? (activeRows.length === 1 ? (activeRows[0] ?? null) : null);
  }

  return null;
}

const GALLERY_KEY_PREFIX = "product_gallery:";

export async function getProductGalleryImages(
  slug: string,
): Promise<string[]> {
  const key = `${GALLERY_KEY_PREFIX}${slug.trim().toLowerCase()}`;
  const defaults = getDefaultProductGalleryUrls();

  try {
    const rows = await withWhatsAppSchemaHealing(() =>
      db
        .select({ value: appSettings.setting_value })
        .from(appSettings)
        .where(eq(appSettings.setting_key, key))
        .limit(1),
    );
    const raw = rows[0]?.value;
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const clean = parsed
        .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
        .map((u) => u.trim());
      if (clean.length > 0) return clean;
    }
    return defaults;
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.warn("[product-gallery] Failed loading gallery:", error);
    }
    return defaults;
  }
}

export async function saveProductGalleryImages(
  slug: string,
  urls: string[],
): Promise<string[]> {
  const key = `${GALLERY_KEY_PREFIX}${slug.trim().toLowerCase()}`;
  const cleaned = urls
    .map((u) => u.trim())
    .filter((u) => u.length > 0)
    .slice(0, 12);

  const serialized = JSON.stringify(cleaned);
  if (serialized.length > 500) {
    throw new Error("Gallery URLs list exceeds maximum allowed storage size.");
  }

  const upsert = async () => {
    await db
      .insert(appSettings)
      .values({ setting_key: key, setting_value: serialized })
      .onDuplicateKeyUpdate({ set: { setting_value: serialized } });
  };

  try {
    await upsert();
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      throw error;
    }
    await ensureWhatsAppSchemaReady();
    await upsert();
  }

  return cleaned;
}
