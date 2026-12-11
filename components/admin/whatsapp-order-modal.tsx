"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, MessageCircle, X } from "lucide-react";
import { formatBdtEnglish } from "@/lib/format";

export interface AdminProductOption {
  id: number;
  slug: string;
  name: string;
  offer_price: number;
  delivery_charge: number;
  max_qty: number;
}

export interface WhatsappOrderPrefill {
  customerName?: string;
  phone?: string;
  fullAddress?: string;
  note?: string;
  ctwaClid?: string;
  adId?: string;
  utmSource?: string;
  utmMedium?: string;
}

interface WhatsappOrderModalProps {
  open: boolean;
  products: AdminProductOption[];
  prefill?: WhatsappOrderPrefill | null;
  onClose: () => void;
  onCreated: (orderNumber: string, orderId?: number) => Promise<void> | void;
}

export function WhatsappOrderModal({
  open,
  products,
  prefill,
  onClose,
  onCreated,
}: WhatsappOrderModalProps) {
  const defaultProduct = products[0];
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [fullAddress, setFullAddress] = useState("");
  const [productSlug, setProductSlug] = useState(
    defaultProduct?.slug ?? "ayat-premium-hearing-aid",
  );
  const [quantity, setQuantity] = useState(1);
  const [deliveryCharge, setDeliveryCharge] = useState(
    String(defaultProduct?.delivery_charge ?? 0),
  );
  const [discountAmount, setDiscountAmount] = useState("0");
  const [note, setNote] = useState("");
  const [orderSource, setOrderSource] = useState<"whatsapp" | "manual">("whatsapp");
  const [status, setStatus] = useState<"placed" | "confirmed">("placed");

  // Optional Meta Attribution fields
  const [showAttribution, setShowAttribution] = useState(false);
  const [ctwaClid, setCtwaClid] = useState("");
  const [fbclid, setFbclid] = useState("");
  const [fbc, setFbc] = useState("");
  const [fbp, setFbp] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [adsetId, setAdsetId] = useState("");
  const [adId, setAdId] = useState("");
  const [utmSource, setUtmSource] = useState("");
  const [utmMedium, setUtmMedium] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !prefill) return;
    if (prefill.customerName !== undefined) setCustomerName(prefill.customerName);
    if (prefill.phone !== undefined) setPhone(prefill.phone);
    if (prefill.fullAddress !== undefined) setFullAddress(prefill.fullAddress);
    if (prefill.note !== undefined) setNote(prefill.note);
    if (prefill.ctwaClid !== undefined) setCtwaClid(prefill.ctwaClid);
    if (prefill.adId !== undefined) setAdId(prefill.adId);
    if (prefill.utmSource !== undefined) setUtmSource(prefill.utmSource);
    if (prefill.utmMedium !== undefined) setUtmMedium(prefill.utmMedium);
    if (prefill.ctwaClid || prefill.adId) {
      setShowAttribution(true);
    }
    setOrderSource("whatsapp");
    setError(null);
  }, [open, prefill]);

  if (!open) return null;

  const selectedProduct =
    products.find((p) => p.slug === productSlug) ?? defaultProduct;
  const unitPrice = selectedProduct?.offer_price ?? 0;
  const parsedQty = Math.min(Math.max(Number(quantity) || 1, 1), 10);
  const parsedDelivery = Math.max(Number(deliveryCharge) || 0, 0);
  const parsedDiscount = Math.max(Number(discountAmount) || 0, 0);
  const calculatedTotal = Math.max(
    0,
    unitPrice * parsedQty + parsedDelivery - parsedDiscount,
  );

  function handleProductChange(slug: string) {
    setProductSlug(slug);
    const found = products.find((p) => p.slug === slug);
    if (found) {
      setDeliveryCharge(String(found.delivery_charge));
    }
  }

  function resetForm() {
    setCustomerName("");
    setPhone("");
    setFullAddress("");
    setProductSlug(defaultProduct?.slug ?? "ayat-premium-hearing-aid");
    setQuantity(1);
    setDeliveryCharge(String(defaultProduct?.delivery_charge ?? 0));
    setDiscountAmount("0");
    setNote("");
    setOrderSource("whatsapp");
    setStatus("placed");
    setShowAttribution(false);
    setCtwaClid("");
    setFbclid("");
    setFbc("");
    setFbp("");
    setCampaignId("");
    setAdsetId("");
    setAdId("");
    setUtmSource("");
    setUtmMedium("");
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_slug: productSlug,
          customer_name: customerName,
          phone,
          full_address: fullAddress,
          quantity: parsedQty,
          delivery_charge: parsedDelivery,
          discount_amount: parsedDiscount,
          note: note || null,
          order_source: orderSource,
          status,
          ctwa_clid: ctwaClid || null,
          fbclid: fbclid || null,
          fbc: fbc || null,
          fbp: fbp || null,
          campaign_id: campaignId || null,
          adset_id: adsetId || null,
          ad_id: adId || null,
          utm_source: utmSource || null,
          utm_medium: utmMedium || null,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        order_id?: number;
        order_number?: string;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.order_number) {
        setError(data.error ?? "Failed to create order.");
        setSubmitting(false);
        return;
      }

      const createdNumber = data.order_number;
      const createdOrderId = data.order_id;
      resetForm();
      await onCreated(createdNumber, createdOrderId);
      onClose();
    } catch {
      setError("Network error while creating order.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10334B]/50 p-3 backdrop-blur-xs sm:p-4">
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-[#10334B] px-6 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#138B89] text-white">
              <MessageCircle className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-extrabold">
                Create WhatsApp / Manual Order
              </h2>
              <p className="text-[11px] text-[#B8D4E3]">
                Enqueues isolated Server CAPI Purchase event (wa_&lt;id&gt;_purchase)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-white/80 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
            >
              {error}
            </div>
          )}

          <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-[#10334B]">
            <span className="font-bold">Attribution Integrity:</span> Orders saved
            without verified Click IDs (<code>ctwa_clid</code> / <code>fbclid</code> /{" "}
            <code>fbc</code>) or UTM/Ad IDs are recorded honestly as{" "}
            <span className="font-bold">Unattributed</span>. Phone matching alone is
            never claimed as confirmed ad attribution.
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Customer Name *
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer full name"
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Phone Number (BD) *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-[#10334B]">
              Full Delivery Address *
            </label>
            <textarea
              rows={2}
              required
              minLength={4}
              value={fullAddress}
              onChange={(e) => setFullAddress(e.target.value)}
              placeholder="House, road, area, thana, district"
              className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Product *
              </label>
              <select
                value={productSlug}
                onChange={(e) => handleProductChange(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base font-semibold text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              >
                {products.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name} ({formatBdtEnglish(p.offer_price)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Quantity (1–10) *
              </label>
              <input
                type="number"
                min={1}
                max={10}
                required
                value={quantity}
                onChange={(e) =>
                  setQuantity(Math.min(Math.max(Number(e.target.value) || 1, 1), 10))
                }
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base font-bold text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Unit Price
              </label>
              <div className="rounded-xl border border-slate-200 bg-slate-100 px-3 py-2.5 text-base font-bold text-slate-700">
                {formatBdtEnglish(unitPrice)}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Delivery Fee (৳)
              </label>
              <input
                type="number"
                min={0}
                value={deliveryCharge}
                onChange={(e) => setDeliveryCharge(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Discount (৳)
              </label>
              <input
                type="number"
                min={0}
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                COD Total
              </label>
              <div className="rounded-xl border border-[#138B89]/30 bg-[#E6F4F4] px-3 py-2.5 text-base font-extrabold text-[#10334B]">
                {formatBdtEnglish(calculatedTotal)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Order Source
              </label>
              <select
                value={orderSource}
                onChange={(e) =>
                  setOrderSource(e.target.value as "whatsapp" | "manual")
                }
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base font-semibold text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="manual">Manual / Phone</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#10334B]">
                Initial Status
              </label>
              <select
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as "placed" | "confirmed")
                }
                className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base font-semibold text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
              >
                <option value="placed">Placed</option>
                <option value="confirmed">Confirmed</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-[#10334B]">
              Order Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Special delivery instructions or WhatsApp summary"
              className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2.5 text-base text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
            />
          </div>

          {/* Collapsible Optional Meta Attribution */}
          <div className="rounded-xl border border-slate-200 bg-[#F8FBFD]">
            <button
              type="button"
              onClick={() => setShowAttribution((prev) => !prev)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-bold text-[#10334B]"
            >
              <span>Optional Meta Attribution (if available)</span>
              {showAttribution ? (
                <ChevronUp className="h-4 w-4 text-slate-500" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" />
              )}
            </button>

            {showAttribution && (
              <div className="grid grid-cols-1 gap-3 border-t border-slate-200 p-4 sm:grid-cols-3">
                <input
                  type="text"
                  value={ctwaClid}
                  onChange={(e) => setCtwaClid(e.target.value)}
                  placeholder="ctwa_clid (Click-to-WhatsApp)"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={fbclid}
                  onChange={(e) => setFbclid(e.target.value)}
                  placeholder="fbclid"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={fbc}
                  onChange={(e) => setFbc(e.target.value)}
                  placeholder="fbc"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={fbp}
                  onChange={(e) => setFbp(e.target.value)}
                  placeholder="fbp"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={campaignId}
                  onChange={(e) => setCampaignId(e.target.value)}
                  placeholder="campaign_id"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={adsetId}
                  onChange={(e) => setAdsetId(e.target.value)}
                  placeholder="adset_id"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={adId}
                  onChange={(e) => setAdId(e.target.value)}
                  placeholder="ad_id"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={utmSource}
                  onChange={(e) => setUtmSource(e.target.value)}
                  placeholder="utm_source"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
                <input
                  type="text"
                  value={utmMedium}
                  onChange={(e) => setUtmMedium(e.target.value)}
                  placeholder="utm_medium"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#10334B] outline-none focus:border-[#138B89]"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 sm:flex sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || products.length === 0}
              className="min-h-[44px] rounded-xl bg-[#138B89] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#0F716F] disabled:opacity-60"
            >
              {submitting ? "Creating..." : "Create Order"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
