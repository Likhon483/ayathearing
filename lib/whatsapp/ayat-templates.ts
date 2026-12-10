import { DOMAIN_1_TO_5_SPECS } from "./templates/domains-1-to-5";
import { DOMAIN_6_TO_10_SPECS } from "./templates/domains-6-to-10";
import {
  buildCategoryTemplates,
  type AyatTemplateCategory,
} from "./templates/types";

export {
  EXACT_ORDER_CONFIRMED_REPLY,
  EXACT_PRODUCT_ORDER_CARD,
  type AyatTemplateCategory,
  type AyatTemplateCategorySpec,
} from "./templates/types";

const ALL_CATEGORY_SPECS = [...DOMAIN_1_TO_5_SPECS, ...DOMAIN_6_TO_10_SPECS];

export const AYAT_TEMPLATE_CATEGORIES: AyatTemplateCategory[] =
  ALL_CATEGORY_SPECS.map((spec) => buildCategoryTemplates(spec));

export const AYAT_HUMAN_TEMPLATES: string[] = AYAT_TEMPLATE_CATEGORIES.flatMap(
  (cat) => cat.templates,
);

interface IndexedCategoryEntry {
  category: AyatTemplateCategory;
  keywordsLower: string[];
  titleWordsLower: string[];
}

const CATEGORY_INDEX: IndexedCategoryEntry[] = AYAT_TEMPLATE_CATEGORIES.map(
  (category) => ({
    category,
    keywordsLower: category.keywords.map((kw) => kw.toLowerCase()),
    titleWordsLower: category.title
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  }),
);

const DEFAULT_FALLBACK_CATEGORY_IDS = [1, 11, 21, 32, 41, 91];

/**
 * Fast (<5ms) keyword + intent matcher across all 100 categories (5,000 templates).
 * Selects up to `limit` concise, diverse templates so Gemini/Gemma input stays well under 16K TPM.
 */
export function findRelevantAyatTemplates(
  userMessage: string,
  limit = 6,
): string[] {
  const safeLimit = Math.max(1, Math.min(limit, 20));
  const query = userMessage.trim().toLowerCase();
  const isBanglaScript = /[\u0980-\u09FF]/.test(userMessage);

  const scored: Array<{ category: AyatTemplateCategory; score: number }> = [];

  if (query.length > 0) {
    const queryTokens = query
      .split(/[\s,।!?.;:'"()\-_/]+/)
      .filter((t) => t.length >= 2);

    for (const entry of CATEGORY_INDEX) {
      let score = 0;

      for (const kw of entry.keywordsLower) {
        if (query.includes(kw)) {
          score += kw.includes(" ") ? 5 : 3;
        } else if (
          queryTokens.some((tok) => kw.includes(tok) && tok.length >= 3)
        ) {
          score += 1;
        }
      }

      for (const tw of entry.titleWordsLower) {
        if (query.includes(tw)) {
          score += 1;
        }
      }

      if (score > 0) {
        scored.push({ category: entry.category, score });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.category.id - b.category.id);

  const selectedCategories: AyatTemplateCategory[] = [];
  for (const item of scored) {
    if (selectedCategories.length >= safeLimit) break;
    selectedCategories.push(item.category);
  }

  if (selectedCategories.length < safeLimit) {
    for (const id of DEFAULT_FALLBACK_CATEGORY_IDS) {
      if (selectedCategories.length >= safeLimit) break;
      const cat = AYAT_TEMPLATE_CATEGORIES.find((c) => c.id === id);
      if (cat && !selectedCategories.some((c) => c.id === id)) {
        selectedCategories.push(cat);
      }
    }
  }

  const results: string[] = [];
  const pickTemplateFromCategory = (cat: AyatTemplateCategory): string | undefined => {
    if (cat.id === 91 || cat.id === 99) {
      return cat.templates[0];
    }
    if (isBanglaScript) {
      return cat.templates[0];
    }
    // Prefer English/Banglish template slice when user wrote in Latin script
    return cat.templates[25] ?? cat.templates[40] ?? cat.templates[0];
  };

  for (const cat of selectedCategories) {
    if (results.length >= safeLimit) break;
    const picked = pickTemplateFromCategory(cat);
    if (picked && !results.includes(picked)) {
      results.push(picked);
    }
  }

  // Fill any remaining slots if multiple top categories existed
  if (results.length < safeLimit && scored.length > 0) {
    for (const item of scored) {
      for (const tpl of item.category.templates) {
        if (results.length >= safeLimit) break;
        if (!results.includes(tpl)) {
          results.push(tpl);
        }
      }
      if (results.length >= safeLimit) break;
    }
  }

  return results.slice(0, safeLimit);
}
