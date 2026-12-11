# AYAT Hearing Care — Production E-Commerce Backend, Admin & Connector

**"Better Hearing, Better Life"** — Production-ready Cash-on-Delivery (COD) e-commerce backend, admin operations dashboard, Meta Conversions API (CAPI v21.0) outbox, and universal zero-dependency static landing-page connector for **AYAT Hearing Care** in Bangladesh.

---

## 1. Domain Topology

| Layer | Domain | Hosting | Purpose |
| :--- | :--- | :--- | :--- |
| **Static Storefront** | `https://ayathearingcare.com` (`www.ayathearingcare.com`) | Hostinger `public_html` | Ultra-fast static HTML/CSS/JS landing pages |
| **Backend & Admin** | `https://app.ayathearingcare.com` | Hostinger Node.js Web App | Next.js App Router APIs, Admin Dashboard (`/admin`), `/ayat-connect.js`, MySQL |

---

## 2. Quick Start (Local Development & Remote MySQL Setup)

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `DATABASE_URL` (pointing to your Hostinger Remote MySQL host for CLI setup, or local MySQL), `AUTH_SECRET`, `ADMIN_SEED_EMAIL`, and `ADMIN_SEED_PASSWORD`.

3. **Push schema / run migrations & seed MySQL:**
   ```bash
   npm run db:push
   npm run db:seed
   ```
   *(Or apply generated SQL migrations from `drizzle/` via `npm run db:migrate`.)*

4. **Run quality checks & build:**
   ```bash
   npm run typecheck
   npm run lint
   npm run build
   ```

5. **Start locally:**
   ```bash
   npm run dev
   ```
   Visit `http://localhost:3000/admin/login`.

---

## 3. Hostinger Node.js Deployment (`https://app.ayathearingcare.com`)

### Environment Variables on Hostinger
Inside Hostinger hPanel → Node.js Web App → Environment Variables, configure:

```env
DATABASE_URL=mysql://DB_USER:DB_PASSWORD@localhost:3306/DB_NAME
AUTH_SECRET=your-random-secret-at-least-32-chars
ADMIN_SEED_EMAIL=admin@ayathearingcare.com
ADMIN_SEED_PASSWORD=your-initial-strong-password
ALLOWED_ORIGINS=https://ayathearingcare.com,https://www.ayathearingcare.com,https://app.ayathearingcare.com
NEXT_PUBLIC_APP_URL=https://app.ayathearingcare.com
NEXT_PUBLIC_STORE_URL=https://ayathearingcare.com
META_PIXEL_ID=your-meta-pixel-id
META_CAPI_ACCESS_TOKEN=your-meta-system-user-access-token
META_TEST_EVENT_CODE=
CRON_SECRET=your-cron-bearer-secret
META_APP_SECRET=your-meta-app-secret-for-webhook-hmac
WHATSAPP_VERIFY_TOKEN=your-whatsapp-webhook-verify-token
WHATSAPP_ACCESS_TOKEN=your-whatsapp-cloud-api-access-token
WHATSAPP_PHONE_NUMBER_ID=your-whatsapp-phone-number-id
GEMINI_API_KEY=your-gemini-api-key-for-chat-order-detection
```

> **Note:** On Hostinger production runtime, MySQL runs on `localhost:3306`. When running `npm run db:push` or `npm run db:seed` from your local workstation, use Hostinger's Remote MySQL hostname/IP in `.env.local`.

### Scheduled Meta CAPI Outbox Retry Cron
Configure a Hostinger Cron Job (every 5–10 minutes) to flush any pending or failed Meta CAPI events with their original `event_id`:
```bash
curl -sS -X POST "https://app.ayathearingcare.com/api/cron/retry-meta" \
  -H "Authorization: Bearer YOUR_CRON_SECRET"
```

---

## 4. Connecting Static Landing Pages (`https://ayathearingcare.com`)

Add the following single script tag before `</body>` on any static HTML landing page:

```html
<script src="https://app.ayathearingcare.com/ayat-connect.js" data-product="AYAT Premium Hearing Aid" defer></script>
```

### Supported `data-ayat` Live Sync Elements
- `data-ayat="name"` — Live product title (preserves `AYAT Premium Hearing Aid × ১ (ডেলিভারি ফ্রি)` summary format)
- `data-ayat="subtitle"` — Product subtitle
- `data-ayat="price"` — Offer price in Bengali numerals (`৳২,৪৯০`)
- `data-ayat="regular-price"` — Regular price in Bengali numerals (`৳৩,৬৯০`)
- `data-ayat="delivery"` — `ফ্রি ডেলিভারি, সারাদেশে` when `0`, or formatted charge
- `data-ayat="warranty"` — Guarantee label (`৩ মাসের রিপ্লেসমেন্ট গ্যারান্টি`)
- `data-ayat="delivery-time"` — Delivery timeframe text (`২ থেকে ৪ দিনের মধ্যে হাতে পাবেন।`)
- `data-ayat="total"` — Live COD total synced with `#ayat-order-form [name="quantity"]`

### Required Form Markup (`#ayat-order-form`)
Ensure `#ayat-order-form` contains inputs named:
- `customer_name`
- `phone`
- `district`
- `upazila`
- `full_address`
- `quantity`
- `note` (optional)
- `honeypot` (hidden anti-bot field)

---

## 5. Key API Endpoints

| Endpoint | Method | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `/ayat-connect.js` | `GET`, `OPTIONS` | Public + CORS | Self-configuring landing-page connector |
| `/api/products/[slug]` | `GET`, `OPTIONS` | Public + CORS | Authoritative product pricing & metadata |
| `/api/orders` | `POST`, `OPTIONS` | Public + CORS | Authoritative server-priced COD order creation |
| `/api/health` | `GET`, `OPTIONS` | Public + CORS | MySQL health probe |
| `/api/cron/retry-meta` | `GET`, `POST`, `OPTIONS` | `CRON_SECRET` Bearer | Retries pending/failed Meta CAPI outbox events |
| `/api/webhooks/whatsapp` | `GET`, `POST` | Meta `WHATSAPP_VERIFY_TOKEN` / `X-Hub-Signature-256` | Receives WhatsApp Cloud API messages, captures `ctwa_clid`, and runs AI order detection |
| `/api/admin/*` | `GET`, `POST`, `PATCH` | HTTP-only JWT | Admin orders, WhatsApp inbox/replies, CSV export, products, settings |
