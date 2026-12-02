import { config as loadEnv } from "dotenv";
import { defineConfig } from "drizzle-kit";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

function getDatabaseUrl(): string {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0) {
    return process.env.DATABASE_URL.trim();
  }

  const host = (process.env.DB_HOST ?? "localhost").trim();
  const port = (process.env.DB_PORT ?? "3306").trim();
  const user = encodeURIComponent((process.env.DB_USER ?? "root").trim());
  const password = encodeURIComponent(process.env.DB_PASSWORD ?? "");
  const database = (process.env.DB_NAME ?? "ayat_hearing_care").trim();

  return `mysql://${user}:${password}@${host}:${port}/${database}`;
}

export default defineConfig({
  schema: "./db/schema.ts",
  out: "./drizzle",
  dialect: "mysql",
  dbCredentials: {
    url: getDatabaseUrl(),
  },
  verbose: true,
  strict: true,
});
