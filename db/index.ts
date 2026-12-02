import { config as loadEnv } from "dotenv";
import mysql, { type Pool, type PoolOptions } from "mysql2/promise";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import * as schema from "./schema";
import { stripWrappingQuotes } from "../lib/env";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

const globalForDb = globalThis as unknown as {
  ayatMysqlPool?: Pool;
  ayatDrizzleDb?: MySql2Database<typeof schema>;
};

function buildPoolConfig(): PoolOptions {
  const databaseUrl = stripWrappingQuotes(process.env.DATABASE_URL);
  const useSsl = stripWrappingQuotes(process.env.DB_SSL).toLowerCase() === "true";

  if (databaseUrl) {
    const parsed = new URL(databaseUrl);
    return {
      host: parsed.hostname || "localhost",
      port: parsed.port ? Number(parsed.port) : 3306,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, ""),
      waitForConnections: true,
      connectionLimit: 10,
      maxIdle: 5,
      idleTimeout: 60_000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10_000,
      charset: "utf8mb4",
      ...(useSsl ? { ssl: { rejectUnauthorized: true } } : {}),
    };
  }

  return {
    host: stripWrappingQuotes(process.env.DB_HOST) || "localhost",
    port: Number(stripWrappingQuotes(process.env.DB_PORT) || "3306"),
    user: stripWrappingQuotes(process.env.DB_USER) || "root",
    password: stripWrappingQuotes(process.env.DB_PASSWORD),
    database: stripWrappingQuotes(process.env.DB_NAME) || "ayat_hearing_care",
    waitForConnections: true,
    connectionLimit: 10,
    maxIdle: 5,
    idleTimeout: 60_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    charset: "utf8mb4",
    ...(useSsl ? { ssl: { rejectUnauthorized: true } } : {}),
  };
}

export function getPool(): Pool {
  if (!globalForDb.ayatMysqlPool) {
    globalForDb.ayatMysqlPool = mysql.createPool(buildPoolConfig());
  }
  return globalForDb.ayatMysqlPool;
}

export function getDb(): MySql2Database<typeof schema> {
  if (!globalForDb.ayatDrizzleDb) {
    globalForDb.ayatDrizzleDb = drizzle(getPool(), {
      schema,
      mode: "default",
    });
  }
  return globalForDb.ayatDrizzleDb;
}

export const db = getDb();
