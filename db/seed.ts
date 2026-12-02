import { config as loadEnv } from "dotenv";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, getPool } from "./index";
import { adminUsers, products } from "./schema";
import { stripWrappingQuotes } from "../lib/env";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

async function seed(): Promise<void> {
  const adminEmail = stripWrappingQuotes(process.env.ADMIN_SEED_EMAIL).toLowerCase();
  const adminPassword = stripWrappingQuotes(process.env.ADMIN_SEED_PASSWORD);

  if (!adminEmail || !adminPassword) {
    throw new Error(
      "ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD must be set before running db:seed.",
    );
  }

  const passwordHash = await bcrypt.hash(adminPassword, 12);

  const existingAdmin = await db
    .select({ id: adminUsers.id })
    .from(adminUsers)
    .where(eq(adminUsers.email, adminEmail))
    .limit(1);

  if (existingAdmin.length > 0 && existingAdmin[0]) {
    await db
      .update(adminUsers)
      .set({
        name: "AYAT Super Admin",
        password_hash: passwordHash,
        is_active: true,
      })
      .where(eq(adminUsers.id, existingAdmin[0].id));
    console.log(`[seed] Updated admin user: ${adminEmail}`);
  } else {
    await db.insert(adminUsers).values({
      name: "AYAT Super Admin",
      email: adminEmail,
      password_hash: passwordHash,
      is_active: true,
    });
    console.log(`[seed] Created admin user: ${adminEmail}`);
  }

  const flagshipProduct = {
    slug: "j-886",
    name: "J-886 রিচার্জেবল হিয়ারিং ডিভাইস",
    subtitle: "৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি · ঢাকায় ২৪–৪৮ ঘণ্টা, সারাদেশে ২–৪ কর্মদিবস",
    offer_price: 2490,
    regular_price: 3600,
    delivery_charge: 0,
    warranty_text: "৩ মাসের রিপ্লেসমেন্ট ওয়ারেন্টি",
    delivery_time_text: "ঢাকায় ২৪–৪৮ ঘণ্টা, সারাদেশে ২–৪ কর্মদিবস",
    max_qty: 5,
    is_active: true,
  };

  await db
    .insert(products)
    .values(flagshipProduct)
    .onDuplicateKeyUpdate({
      set: {
        name: flagshipProduct.name,
        subtitle: flagshipProduct.subtitle,
        offer_price: flagshipProduct.offer_price,
        regular_price: flagshipProduct.regular_price,
        delivery_charge: flagshipProduct.delivery_charge,
        warranty_text: flagshipProduct.warranty_text,
        delivery_time_text: flagshipProduct.delivery_time_text,
        max_qty: flagshipProduct.max_qty,
        is_active: flagshipProduct.is_active,
      },
    });

  console.log(`[seed] Upserted flagship product: ${flagshipProduct.slug}`);
}

seed()
  .then(async () => {
    await getPool().end();
    console.log("[seed] Completed successfully.");
    process.exit(0);
  })
  .catch(async (error) => {
    console.error("[seed] Failed:", error);
    await getPool().end().catch(() => undefined);
    process.exit(1);
  });
