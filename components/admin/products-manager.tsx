"use client";

import { useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Edit3,
  Package,
  Plus,
  Power,
  X,
} from "lucide-react";
import { formatBdtBangla, formatBdtEnglish } from "@/lib/format";

export interface AdminProductItem {
  id: number;
  slug: string;
  name: string;
  subtitle: string;
  offer_price: number;
  regular_price: number;
  delivery_charge: number;
  warranty_text: string;
  delivery_time_text: string;
  max_qty: number;
  is_active: boolean;
  updated_at: string;
}

interface ProductsManagerProps {
  initialProducts: AdminProductItem[];
  appUrl: string;
}

interface ProductFormState {
  slug: string;
  name: string;
  subtitle: string;
  offer_price: string;
  regular_price: string;
  delivery_charge: string;
  warranty_text: string;
  delivery_time_text: string;
  max_qty: string;
  is_active: boolean;
}

const EMPTY_FORM: ProductFormState = {
  slug: "",
  name: "",
  subtitle: "",
  offer_price: "2490",
  regular_price: "3600",
  delivery_charge: "0",
  warranty_text: "৩ মাসের রিপ্লেসমেন্ট ওয়ারেন্টি",
  delivery_time_text: "ঢাকায় ২৪–৪৮ ঘণ্টা, সারাদেশে ২–৪ কর্মদিবস",
  max_qty: "5",
  is_active: true,
};

export function ProductsManager({
  initialProducts,
  appUrl,
}: ProductsManagerProps) {
  const [products, setProducts] = useState<AdminProductItem[]>(initialProducts);
  const [editingProduct, setEditingProduct] = useState<AdminProductItem | null>(
    null,
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [scriptModalSlug, setScriptModalSlug] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  function openCreateModal() {
    setEditingProduct(null);
    setForm(EMPTY_FORM);
    setError(null);
    setModalOpen(true);
  }

  function openEditModal(product: AdminProductItem) {
    setEditingProduct(product);
    setForm({
      slug: product.slug,
      name: product.name,
      subtitle: product.subtitle,
      offer_price: String(product.offer_price),
      regular_price: String(product.regular_price),
      delivery_charge: String(product.delivery_charge),
      warranty_text: product.warranty_text,
      delivery_time_text: product.delivery_time_text,
      max_qty: String(product.max_qty),
      is_active: product.is_active,
    });
    setError(null);
    setModalOpen(true);
  }

  async function refreshProducts() {
    const res = await fetch("/api/admin/products", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { products: AdminProductItem[] };
      setProducts(data.products);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const payload = {
      slug: form.slug.trim().toLowerCase(),
      name: form.name.trim(),
      subtitle: form.subtitle.trim(),
      offer_price: Number(form.offer_price),
      regular_price: Number(form.regular_price),
      delivery_charge: Number(form.delivery_charge),
      warranty_text: form.warranty_text.trim(),
      delivery_time_text: form.delivery_time_text.trim(),
      max_qty: Number(form.max_qty),
      is_active: form.is_active,
    };

    try {
      const endpoint = editingProduct
        ? `/api/admin/products/${editingProduct.id}`
        : "/api/admin/products";
      const method = editingProduct ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Failed to save product.");
        setSaving(false);
        return;
      }

      await refreshProducts();
      setModalOpen(false);
    } catch {
      setError("Network error while saving product.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(product: AdminProductItem) {
    setTogglingId(product.id);
    try {
      const res = await fetch(`/api/admin/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !product.is_active }),
      });
      if (res.ok) {
        await refreshProducts();
      }
    } finally {
      setTogglingId(null);
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  }

  const scriptSnippet = scriptModalSlug
    ? `<script src="${appUrl}/ayat-connect.js" data-product="${scriptModalSlug}" defer></script>`
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#10334B]">
            Products & Price Manager
          </h1>
          <p className="text-sm text-slate-600">
            Update live BDT pricing, delivery charges, and copy static HTML connector tags.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#138B89] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#0F716F]"
        >
          <Plus className="h-4 w-4" />
          <span>Add Product</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {products.map((product) => (
          <div
            key={product.id}
            className="flex flex-col justify-between rounded-2xl border border-[#D7E6EE] bg-white p-5 shadow-xs"
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#10334B] px-2 py-0.5 font-mono text-xs font-bold text-[#F5B735]">
                      {product.slug}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                        product.is_active
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-slate-200 bg-slate-100 text-slate-500"
                      }`}
                    >
                      {product.is_active ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <h2 className="mt-2 text-lg font-extrabold text-[#10334B]">
                    {product.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">{product.subtitle}</p>
                </div>

                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F3F8FA] text-[#138B89]">
                  <Package className="h-5 w-5" />
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-[#F3F8FA] p-3.5 sm:grid-cols-4">
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    Offer Price
                  </div>
                  <div className="text-base font-extrabold text-[#138B89]">
                    {formatBdtEnglish(product.offer_price)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatBdtBangla(product.offer_price)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    Regular Price
                  </div>
                  <div className="text-base font-bold text-slate-700 line-through">
                    {formatBdtEnglish(product.regular_price)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    Delivery
                  </div>
                  <div className="text-sm font-bold text-[#10334B]">
                    {product.delivery_charge <= 0
                      ? "Free (৳0)"
                      : formatBdtEnglish(product.delivery_charge)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-slate-500">
                    Max Qty
                  </div>
                  <div className="text-sm font-bold text-[#10334B]">
                    {product.max_qty} pcs
                  </div>
                </div>
              </div>

              <div className="mt-3 space-y-1 text-xs text-slate-600">
                <div>
                  <span className="font-semibold text-[#10334B]">Warranty:</span>{" "}
                  {product.warranty_text}
                </div>
                <div>
                  <span className="font-semibold text-[#10334B]">Delivery Time:</span>{" "}
                  {product.delivery_time_text}
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setScriptModalSlug(product.slug)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#10334B] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#138B89]"
              >
                <Code2 className="h-3.5 w-3.5 text-[#F5B735]" />
                <span>Copy Script Tag</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={togglingId === product.id}
                  onClick={() => void handleToggleActive(product)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Power className="h-3.5 w-3.5" />
                  <span>{product.is_active ? "Deactivate" : "Activate"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(product)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#CBE0EB] bg-[#F3F8FA] px-3 py-2 text-xs font-bold text-[#10334B] transition hover:bg-[#E1EFF5]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Add / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10334B]/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#10334B]">
                {editingProduct ? `Edit ${editingProduct.slug}` : "Add New Product"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Product Slug *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="e.g. j-886"
                    className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 font-mono text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Max Qty per Order *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={form.max_qty}
                    onChange={(e) => setForm({ ...form, max_qty: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  Product Name (Bangla / English) *
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  Subtitle *
                </label>
                <textarea
                  rows={2}
                  required
                  value={form.subtitle}
                  onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Offer Price (৳) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={form.offer_price}
                    onChange={(e) =>
                      setForm({ ...form, offer_price: e.target.value })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm font-bold text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Regular Price (৳) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={form.regular_price}
                    onChange={(e) =>
                      setForm({ ...form, regular_price: e.target.value })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#10334B]">
                    Delivery (৳, 0=Free) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={form.delivery_charge}
                    onChange={(e) =>
                      setForm({ ...form, delivery_charge: e.target.value })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  Warranty Text *
                </label>
                <input
                  type="text"
                  required
                  value={form.warranty_text}
                  onChange={(e) =>
                    setForm({ ...form, warranty_text: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#10334B]">
                  Delivery Time Text *
                </label>
                <input
                  type="text"
                  required
                  value={form.delivery_time_text}
                  onChange={(e) =>
                    setForm({ ...form, delivery_time_text: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200 bg-[#F3F8FA] px-3 py-2 text-sm text-[#10334B] outline-none focus:border-[#138B89] focus:bg-white"
                />
              </div>

              <label className="flex items-center gap-2 pt-1 text-sm font-semibold text-[#10334B]">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) =>
                    setForm({ ...form, is_active: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-[#138B89]"
                />
                <span>Product is active and accepting orders</span>
              </label>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#138B89] px-5 py-2 text-sm font-bold text-white hover:bg-[#0F716F] disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Copy Script Tag Modal */}
      {scriptModalSlug && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#10334B]/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-extrabold text-[#10334B]">
                  Static Landing Page Connector
                </h2>
                <p className="text-xs text-slate-500">
                  Paste this snippet before <code>&lt;/body&gt;</code> on{" "}
                  <span className="font-semibold">ayathearingcare.com</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScriptModalSlug(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-[#10334B] p-4 text-white">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#F5B735]">
                  Script Tag ({scriptModalSlug})
                </span>
                <button
                  type="button"
                  onClick={() => void copyText("script", scriptSnippet)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#138B89] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#17A5A2]"
                >
                  {copiedKey === "script" ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Script</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto font-mono text-xs text-teal-100">
                {scriptSnippet}
              </pre>
            </div>

            <div className="mt-5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Supported <code>data-ayat</code> Attributes & Form Fields
              </h3>
              <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 text-xs">
                <table className="w-full border-collapse text-left">
                  <thead className="bg-[#F3F8FA] text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-bold">Attribute / Selector</th>
                      <th className="px-3 py-2 font-bold">Auto-Populated Content</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;name&quot;
                      </td>
                      <td className="px-3 py-2">Product title from MySQL</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;price&quot;
                      </td>
                      <td className="px-3 py-2">Offer price in Bangla (e.g., ৳২,৪৯০)</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;regular-price&quot;
                      </td>
                      <td className="px-3 py-2">Regular price in Bangla (e.g., ৳৩,৬০০)</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;delivery&quot;
                      </td>
                      <td className="px-3 py-2">ফ্রি or formatted delivery charge</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;warranty&quot;
                      </td>
                      <td className="px-3 py-2">Warranty text</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;delivery-time&quot;
                      </td>
                      <td className="px-3 py-2">Estimated delivery timeframe</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        data-ayat=&quot;total&quot;
                      </td>
                      <td className="px-3 py-2">
                        Live total synced with <code>[name=&quot;quantity&quot;]</code>
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-mono text-[#10334B]">
                        #ayat-order-form
                      </td>
                      <td className="px-3 py-2">
                        Required fields: <code>customer_name</code>,{" "}
                        <code>phone</code>, <code>district</code>, <code>upazila</code>,{" "}
                        <code>full_address</code>, <code>quantity</code> (optional:{" "}
                        <code>note</code>, <code>honeypot</code>)
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
