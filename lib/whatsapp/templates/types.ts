export const EXACT_PRODUCT_ORDER_CARD = [
  "📌 AYAT Premium Hearing Aid",
  "",
  "✅ এক চার্জে সর্বোচ্চ ৫০ ঘণ্টা ব্যবহার",
  "✅ ৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি",
  "✅ ভলিউম কম-বেশি করার সুবিধা",
  "✅ হালকা, আরামদায়ক ও ব্যবহারে সহজ",
  "",
  "✅ অফার মূল্য: ২৪৯০৳",
  "✅ ফ্রি ডেলিভারি",
  "",
  "✅ অর্ডার করতে:",
  "আপনার নাম, মোবাইল নাম্বার ও সম্পূর্ণ ঠিকানা দিন।।",
].join("\n");

export const EXACT_ORDER_CONFIRMED_REPLY =
  "ধন্যবাদ আপনার অর্ডারটি কনফার্ম হয়ে গেছে";

export interface AyatTemplateCategorySpec {
  id: number;
  slug: string;
  domain: string;
  title: string;
  keywords: string[];
  bnFacts: [string, string, string, string, string];
  banglishFacts: [string, string, string, string, string];
  enFacts: [string, string];
  exactPrimaryTemplate?: string;
}

export interface AyatTemplateCategory {
  id: number;
  slug: string;
  domain: string;
  title: string;
  keywords: string[];
  templates: string[];
}

const BN_LEAD_STYLES = [
  (fact: string) => fact,
  (fact: string) => `জি, ${fact}`,
  (fact: string) => `অবশ্যই, ${fact}`,
  (fact: string) => `জানিয়ে রাখছি, ${fact}`,
  (fact: string) => `${fact} আরও কিছু জানতে চাইলে জানাবেন।`,
] as const;

const BANGLISH_LEAD_STYLES = [
  (fact: string) => fact,
  (fact: string) => `Ji, ${fact}`,
  (fact: string) => `${fact} Aro kichu janar thakle bolben.`,
] as const;

const EN_LEAD_STYLES = [
  (fact: string) => fact,
  (fact: string) => `Sure, ${fact}`,
  (fact: string) => `Please note: ${fact}`,
  (fact: string) => `For your convenience, ${fact}`,
  (fact: string) => `${fact} Let us know if you need any help.`,
] as const;

/**
 * Generates 50 unique, natural human-style Bangla (25), Banglish (15),
 * and English (10) templates for a given category specification.
 */
export function buildCategoryTemplates(
  spec: AyatTemplateCategorySpec,
): AyatTemplateCategory {
  const templates: string[] = [];

  if (spec.exactPrimaryTemplate) {
    templates.push(spec.exactPrimaryTemplate);
  }

  for (const fact of spec.bnFacts) {
    for (const style of BN_LEAD_STYLES) {
      if (templates.length >= 25) break;
      const candidate = style(fact).trim();
      if (!templates.includes(candidate)) {
        templates.push(candidate);
      }
    }
  }

  for (const fact of spec.banglishFacts) {
    for (const style of BANGLISH_LEAD_STYLES) {
      const candidate = style(fact).trim();
      if (!templates.includes(candidate)) {
        templates.push(candidate);
      }
    }
  }

  for (const fact of spec.enFacts) {
    for (const style of EN_LEAD_STYLES) {
      const candidate = style(fact).trim();
      if (!templates.includes(candidate)) {
        templates.push(candidate);
      }
    }
  }

  // Ensure exact length 50 cleanly if exactPrimaryTemplate replaced one slot
  const trimmed = templates.slice(0, 50);

  return {
    id: spec.id,
    slug: spec.slug,
    domain: spec.domain,
    title: spec.title,
    keywords: spec.keywords,
    templates: trimmed,
  };
}
