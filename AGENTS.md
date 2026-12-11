# AGENTS.md — AYAT Hearing Care Engineering Guide

This repository powers **AYAT Hearing Care** (`https://app.ayathearingcare.com`), the e-commerce backend, admin dashboard, Meta Conversions API (CAPI) outbox, and universal static landing-page connector for `https://ayathearingcare.com`.

## Architecture & Domain Topology
- **Static Landing Pages (`https://ayathearingcare.com` & `https://www.ayathearingcare.com`)**: Pure static HTML/CSS/JS hosted on Hostinger `public_html`. Connects to the backend via `<script src="https://app.ayathearingcare.com/ayat-connect.js" data-product="<slug>" defer></script>`.
- **Backend, API & Admin (`https://app.ayathearingcare.com`)**: Next.js (App Router, TypeScript strict mode) running as a Hostinger Node.js Web App backed by MySQL (`drizzle-orm` + `mysql2`).

## Directory Structure
- `db/schema.ts`: Authoritative Drizzle MySQL schema (`products`, `orders`, `order_status_history`, `admin_users`, `meta_event_outbox`).
- `db/index.ts`: MySQL connection pool & Drizzle client (supports `DATABASE_URL` or discrete `DB_*` env vars, both remote MySQL and Hostinger `localhost:3306`).
- `db/seed.ts`: Idempotent CLI seed for initial Super Admin (`ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`) and flagship `ayat-premium-hearing-aid` (`AYAT Premium Hearing Aid`) product.
- `lib/cors.ts`: Centralized dynamic CORS header resolution from `ALLOWED_ORIGINS` + `OPTIONS` `204` preflight helper.
- `lib/auth.ts`: `jose` HTTP-only JWT admin session signing/verification + `bcryptjs` password verification.
- `lib/validation.ts`: Strict `zod` schemas, Bangladeshi phone normalization (`01XXXXXXXXX` for DB, `8801XXXXXXXXX` for Meta CAPI), and honeypot checks.
- `lib/orders.ts`: Transactional COD order creation (never trusts client prices; computes authoritative BDT total from MySQL).
- `lib/meta/capi.ts`: Meta Graph API `v21.0` Purchase dispatch and outbox retry processor.
- `lib/rate-limit.ts`: In-memory IP & phone rate limiting for public order submission.
- `lib/format.ts`: Bengali numeral (`০-৯`) and BDT (`৳`) formatting helpers.
- `lib/csv.ts`: Steadfast/Pathao courier-ready CSV exporter with formula-injection protection.
- `app/ayat-connect.js/route.ts`: Self-configuring vanilla JS landing-page connector served with dynamic CORS headers.

## Non-Negotiable Engineering Rules
1. **Authoritative Server Pricing**: Never trust prices, totals, or delivery charges submitted from browsers. Always compute `total_amount = (offer_price * quantity) + delivery_charge` from MySQL inside `POST /api/orders`.
2. **CORS Everywhere Public**: Every `/api/*` route and `/ayat-connect.js` must handle `OPTIONS` preflight with `204` and apply `lib/cors.ts` headers.
3. **No Public Signup**: Admin access is strictly via `/admin/login` and seeded/DB-managed `admin_users`. All `/admin/*` pages (except `/admin/login`) and `/api/admin/*` routes must verify the HTTP-only JWT cookie server-side.
4. **Deduplicated Meta Tracking**: Browser `fbq('track', 'Purchase', ..., { eventID })` fires ONLY after `POST /api/orders` returns `201`/`200` with `event_id`. CAPI uses the identical `event_id` and SHA-256 hashes normalized `8801XXXXXXXXX` phones.
5. **No Hardcoded Secrets or Prices**: Keep credentials in `.env.local` / Hostinger env vars and product prices in MySQL.
6. **Verify Before Finishing**: Always run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` after changes.

## Pre-Approved Local Verification Commands
The following workspace-local commands are read-only or codegen-only (they do not mutate live production databases, push to GitHub, or deploy to Hostinger) and are pre-approved to run autonomously without prompting:
- `npm test`
- `npm run typecheck`
- `npm run lint`
- `npm run build`
- `npx drizzle-kit generate`
