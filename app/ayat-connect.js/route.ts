import { NextRequest, NextResponse } from "next/server";
import { applyCorsHeaders, handleCorsPreflight } from "@/lib/cors";
import { stripWrappingQuotes } from "@/lib/env";

export const dynamic = "force-dynamic";

const FALLBACK_WHATSAPP_CHANNEL_URL =
  "https://chat.whatsapp.com/EpfVFNLFJi1IiW3rRwDTqO?s=cl&p=a&iam=2";

function buildConnectorScript(defaultWhatsappUrl: string): string {
  return `(function () {
  "use strict";

  if (window.__ayatConnectInitialized) {
    return;
  }
  window.__ayatConnectInitialized = true;

  var DEFAULT_API_BASE = "https://app.ayathearingcare.com";
  var DEFAULT_WHATSAPP_CHANNEL_URL = ${JSON.stringify(defaultWhatsappUrl)};
  var DEFAULT_CONTENT_NAME = "AYAT Premium Hearing Aid";
  var DEFAULT_CONTENT_ID = "ayat-premium-hearing-aid";
  var DEFAULT_OFFER_VALUE = 2490;
  var HELPLINE = "01402038494";
  var BANGLA_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  var BANGLA_TO_ASCII = {
    "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4",
    "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9"
  };

  var scriptEl = document.currentScript || document.querySelector('script[src*="ayat-connect.js"]');
  var apiBase = DEFAULT_API_BASE;
  var productSlug = DEFAULT_CONTENT_ID;
  var trackingContentId = DEFAULT_CONTENT_ID;
  var whatsappChannelUrl = DEFAULT_WHATSAPP_CHANNEL_URL;

  if (scriptEl) {
    try {
      var parsedUrl = new URL(scriptEl.src, window.location.href);
      apiBase = parsedUrl.origin;
    } catch (_err) {
      apiBase = DEFAULT_API_BASE;
    }
    var attrSlug = scriptEl.getAttribute("data-product");
    if (attrSlug && attrSlug.trim()) {
      productSlug = attrSlug.trim();
      var normalizedAttr = productSlug.toLowerCase().replace(/\\s+/g, "-");
      trackingContentId =
        normalizedAttr === "ayat-premium-hearing-aid" || normalizedAttr === "j886"
          ? DEFAULT_CONTENT_ID
          : normalizedAttr;
    }
    var attrWhatsapp = scriptEl.getAttribute("data-whatsapp-channel");
    if (attrWhatsapp && /^https?:\\/\\//i.test(attrWhatsapp.trim())) {
      whatsappChannelUrl = attrWhatsapp.trim();
    }
  }

  function toBangla(value) {
    return String(value).replace(/\\d/g, function (d) {
      return BANGLA_DIGITS[Number(d)] || d;
    });
  }

  function toAsciiDigits(value) {
    return String(value || "").replace(/[০-৯]/g, function (ch) {
      return BANGLA_TO_ASCII[ch] || ch;
    });
  }

  function formatBdt(amount) {
    var num = Number(amount) || 0;
    try {
      return "৳" + toBangla(num.toLocaleString("en-IN"));
    } catch (_err) {
      return "৳" + toBangla(num);
    }
  }

  function normalizePhone(raw) {
    var cleaned = toAsciiDigits(raw).replace(/[\\s\\-().]/g, "");
    if (cleaned.indexOf("+880") === 0) {
      cleaned = "0" + cleaned.slice(4);
    } else if (cleaned.indexOf("00880") === 0) {
      cleaned = "0" + cleaned.slice(5);
    } else if (cleaned.indexOf("880") === 0 && cleaned.length === 13) {
      cleaned = "0" + cleaned.slice(3);
    }
    return /^01[3-9]\\d{8}$/.test(cleaned) ? cleaned : null;
  }

  function getCookie(name) {
    var prefix = name + "=";
    var parts = (document.cookie || "").split(";");
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (part.indexOf(prefix) === 0) {
        return decodeURIComponent(part.slice(prefix.length));
      }
    }
    return null;
  }

  function setCookie(name, value) {
    try {
      document.cookie =
        name +
        "=" +
        encodeURIComponent(value) +
        "; path=/; max-age=7776000; SameSite=Lax";
    } catch (_err) {
      // ignore cookie errors in restricted environments
    }
  }

  function generateId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return prefix + "_" + window.crypto.randomUUID();
    }
    return (
      prefix +
      "_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2, 10)
    );
  }

  function getOrCreateSessionKey() {
    var key = "ayat_attr_sid";
    try {
      var existing = window.localStorage.getItem(key);
      if (existing) return existing;
      var fresh = generateId("sid");
      window.localStorage.setItem(key, fresh);
      return fresh;
    } catch (_err) {
      return generateId("sid");
    }
  }

  function getQueryParam(name) {
    try {
      var search = (window.location && window.location.search) || "";
      if (!search) {
        var href = (window.location && window.location.href) || "";
        var qIdx = href.indexOf("?");
        if (qIdx >= 0) search = href.slice(qIdx);
      }
      var qs = new URLSearchParams(search);
      var val = qs.get(name);
      return val && val.trim() ? val.trim() : null;
    } catch (_err) {
      return null;
    }
  }

  function ensureMetaCookies() {
    var fbp = getCookie("_fbp");
    if (!fbp) {
      var rand10 = String(Math.floor(1000000000 + Math.random() * 9000000000));
      fbp = "fb.1." + Date.now() + "." + rand10;
      setCookie("_fbp", fbp);
    }

    var fbclid = getQueryParam("fbclid");
    var fbc = getCookie("_fbc");
    if (fbclid && (!fbc || fbc.indexOf(fbclid) === -1)) {
      fbc = "fb.1." + Date.now() + "." + fbclid;
      setCookie("_fbc", fbc);
    }

    return {
      fbp: fbp,
      fbc: fbc,
      fbclid: fbclid,
      sessionKey: getOrCreateSessionKey()
    };
  }

  function setTextAll(selector, text) {
    if (text === undefined || text === null) return;
    var nodes = document.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = String(text);
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function init() {
    var metaIds = ensureMetaCookies();
    var state = {
      product: null,
      submitting: false,
      firedEvents: {},
      viewContentSent: false,
      lastLeadPhone: null
    };

    var form = document.getElementById("ayat-order-form");
    var qtyInput = form ? form.querySelector('[name="quantity"]') : null;

    function getOfferValue() {
      return state.product && typeof state.product.offer_price === "number"
        ? state.product.offer_price
        : DEFAULT_OFFER_VALUE;
    }

    function readVisitorContactInputs() {
      var phoneEl =
        (form && form.querySelector('[name="phone"]')) ||
        document.querySelector('[name="phone"]');
      var nameEl =
        (form && form.querySelector('[name="customer_name"]')) ||
        document.querySelector('[name="customer_name"], [name="name"]');
      var addressEl =
        (form && form.querySelector('[name="full_address"]')) ||
        document.querySelector('[name="full_address"], [name="address"]');
      var districtEl =
        (form && form.querySelector('[name="district"]')) ||
        document.querySelector('[name="district"], [name="city"]');

      var phone = phoneEl ? normalizePhone(phoneEl.value) : null;
      var name = nameEl && nameEl.value ? nameEl.value.trim() : null;
      var city =
        districtEl && districtEl.value && districtEl.value.trim()
          ? districtEl.value.trim()
          : addressEl && addressEl.value && addressEl.value.trim()
            ? addressEl.value.trim()
            : null;

      return { phone: phone, name: name, city: city };
    }

    function dispatchFullFunnelEvent(eventName, pixelParams, options) {
      var opts = options || {};
      var eventId = opts.eventId || generateId("evt_" + eventName.toLowerCase());
      if (state.firedEvents[eventId]) {
        return eventId;
      }
      state.firedEvents[eventId] = true;

      if (!opts.skipPixel && typeof window.fbq === "function") {
        try {
          window.fbq("track", eventName, pixelParams || {}, { eventID: eventId });
        } catch (_err) {
          // ignore pixel errors
        }
      }

      if (!opts.skipCapi) {
        var contact = readVisitorContactInputs();
        var trackBody = {
          eventName: eventName,
          eventId: eventId,
          sourceUrl: (window.location && window.location.href) || undefined,
          fbp: metaIds.fbp || undefined,
          fbc: metaIds.fbc || undefined,
          fbclid: metaIds.fbclid || undefined,
          sessionKey: metaIds.sessionKey,
          phone: opts.phone || contact.phone || undefined,
          name: opts.name || contact.name || undefined,
          city: opts.city || contact.city || undefined,
          value:
            typeof opts.value === "number" ? opts.value : getOfferValue(),
          productSlug: trackingContentId,
          quantity: opts.quantity
        };

        var trackUrl = apiBase + "/api/meta/track";
        var serialized = JSON.stringify(trackBody);
        try {
          if (
            opts.useBeacon &&
            typeof navigator !== "undefined" &&
            typeof navigator.sendBeacon === "function" &&
            typeof Blob === "function"
          ) {
            navigator.sendBeacon(
              trackUrl,
              new Blob([serialized], { type: "application/json" })
            );
          } else {
            fetch(trackUrl, {
              method: "POST",
              mode: "cors",
              credentials: "omit",
              keepalive: Boolean(opts.keepalive),
              headers: { "Content-Type": "application/json" },
              body: serialized
            }).catch(function () {
              // non-blocking telemetry
            });
          }
        } catch (_err) {
          // ignore network errors
        }
      }

      return eventId;
    }

    // 1. Deduplicated PageView on landing
    dispatchFullFunnelEvent("PageView", {});

    // 2. ViewContent once visitor scrolls 50% OR stays 15 seconds
    function fireViewContentOnce() {
      if (state.viewContentSent) return;
      state.viewContentSent = true;
      dispatchFullFunnelEvent("ViewContent", {
        content_name: DEFAULT_CONTENT_NAME,
        content_ids: [trackingContentId],
        content_type: "product",
        currency: "BDT",
        value: getOfferValue()
      });
    }

    if (typeof window.addEventListener === "function") {
      window.addEventListener(
        "scroll",
        function () {
          if (state.viewContentSent) return;
          try {
            var docEl = document.documentElement || {};
            var bodyEl = document.body || {};
            var scrollTop =
              window.scrollY ||
              window.pageYOffset ||
              docEl.scrollTop ||
              bodyEl.scrollTop ||
              0;
            var viewHeight = window.innerHeight || docEl.clientHeight || 0;
            var fullHeight = Math.max(
              docEl.scrollHeight || 0,
              bodyEl.scrollHeight || 0
            );
            if (fullHeight > 0 && (scrollTop + viewHeight) / fullHeight >= 0.5) {
              fireViewContentOnce();
            }
          } catch (_err) {
            // ignore scroll measurement error
          }
        },
        { passive: true }
      );
    }

    var vcTimer = setTimeout(fireViewContentOnce, 15000);
    if (vcTimer && typeof vcTimer === "object" && typeof vcTimer.unref === "function") {
      vcTimer.unref();
    }

    // 3. Intercept WhatsApp (wa.me / api.whatsapp.com) & tel: clicks -> Contact + InitiateCheckout
    if (typeof document.addEventListener === "function") {
      document.addEventListener("click", function (ev) {
        try {
          var node = ev && ev.target;
          var anchor = null;
          while (node && node !== document) {
            if (node.tagName === "A" || (node.nodeName && node.nodeName.toUpperCase() === "A")) {
              anchor = node;
              break;
            }
            node = node.parentNode;
          }
          if (!anchor) return;
          var href = (anchor.getAttribute && anchor.getAttribute("href")) || anchor.href || "";
          if (!href) return;
          var isContactTarget =
            /wa\\.me|api\\.whatsapp\\.com|whatsapp:|tel:/i.test(href);
          if (!isContactTarget) return;

          var offerVal = getOfferValue();
          var commonParams = {
            content_name: DEFAULT_CONTENT_NAME,
            content_ids: [trackingContentId],
            content_type: "product",
            currency: "BDT",
            value: offerVal
          };

          dispatchFullFunnelEvent("Contact", commonParams, {
            keepalive: true,
            useBeacon: true
          });
          dispatchFullFunnelEvent("InitiateCheckout", commonParams, {
            keepalive: true,
            useBeacon: true
          });
        } catch (_err) {
          // never block navigation
        }
      });
    }

    function getQty() {
      if (!qtyInput) return 1;
      var maxQty = state.product && state.product.max_qty ? state.product.max_qty : (parseInt(qtyInput.getAttribute("max") || "5", 10) || 5);
      var raw = parseInt(toAsciiDigits(qtyInput.value), 10);
      if (isNaN(raw) || raw < 1) return 1;
      if (raw > maxQty) return maxQty;
      return raw;
    }

    function syncNameNodes(product, qty) {
      var nameNodes = document.querySelectorAll('[data-ayat="name"]');
      var deliverySuffix =
        product.delivery_charge <= 0
          ? "ডেলিভারি ফ্রি"
          : "ডেলিভারি চার্জ " + formatBdt(product.delivery_charge);
      for (var i = 0; i < nameNodes.length; i++) {
        var node = nameNodes[i];
        var existing = (node.textContent || "").trim();
        if (
          (typeof node.getAttribute === "function" &&
            node.getAttribute("data-ayat-summary") === "1") ||
          existing.indexOf("×") !== -1
        ) {
          if (typeof node.setAttribute === "function") {
            node.setAttribute("data-ayat-summary", "1");
          }
          node.textContent =
            product.name + " × " + toBangla(qty) + " (" + deliverySuffix + ")";
        } else {
          node.textContent = product.name;
        }
      }
    }

    function syncWarrantyNodes(warrantyText) {
      var nodes = document.querySelectorAll('[data-ayat="warranty"]');
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var existing = (node.textContent || "").trim();
        var target = String(warrantyText || "");
        if (existing && !/^[০-৯0-9]/.test(existing)) {
          // index.html places standalone "৩" above "মাস গ্যারান্টি"; prevent "৩ ৩..." duplication
          if (/গ্যারান্টি|ওয়ারেন্টি|ওয়ারেন্টি/.test(existing) && existing.length <= 24) {
            node.textContent = existing.replace(/ওয়ারেন্টি|ওয়ারেন্টি/g, "গ্যারান্টি");
          } else {
            node.textContent = target.replace(/^[০-৯0-9]+\\s*/, "");
          }
        } else {
          node.textContent = target;
        }
      }
    }

    function updateTotal() {
      if (!state.product) return;
      var qty = getQty();
      var total = state.product.offer_price * qty + state.product.delivery_charge;
      syncNameNodes(state.product, qty);
      setTextAll('[data-ayat="total"]', formatBdt(total));
      var qtyLabel = document.getElementById("ayat-qty-label");
      if (qtyLabel) {
        qtyLabel.textContent = toBangla(qty);
      }
    }

    function applyProduct(product) {
      state.product = product;
      if (product.slug) {
        productSlug = product.slug;
      }
      setTextAll('[data-ayat="subtitle"]', product.subtitle);
      setTextAll('[data-ayat="price"]', formatBdt(product.offer_price));
      setTextAll('[data-ayat="regular-price"]', formatBdt(product.regular_price));
      setTextAll(
        '[data-ayat="delivery"]',
        product.delivery_charge <= 0
          ? "ফ্রি ডেলিভারি, সারাদেশে"
          : formatBdt(product.delivery_charge)
      );
      syncWarrantyNodes(product.warranty_text);
      setTextAll('[data-ayat="delivery-time"]', product.delivery_time_text);

      if (qtyInput && product.max_qty) {
        qtyInput.setAttribute("max", String(product.max_qty));
        var current = parseInt(toAsciiDigits(qtyInput.value), 10);
        if (!isNaN(current) && current > product.max_qty) {
          qtyInput.value = String(product.max_qty);
        }
      }
      updateTotal();
    }

    fetch(apiBase + "/api/products/" + encodeURIComponent(productSlug), {
      method: "GET",
      mode: "cors",
      credentials: "omit"
    })
      .then(function (res) {
        if (!res.ok) throw new Error("Product fetch failed");
        return res.json();
      })
      .then(function (data) {
        if (data && data.slug) {
          applyProduct(data);
        }
      })
      .catch(function () {
        // Keep static HTML fallback values if offline
      });

    // Capture Lead when visitor enters valid BD phone into landing inputs
    function maybeCaptureLead() {
      var contact = readVisitorContactInputs();
      if (!contact.phone || state.lastLeadPhone === contact.phone) return;
      state.lastLeadPhone = contact.phone;
      dispatchFullFunnelEvent(
        "Lead",
        {
          content_name: DEFAULT_CONTENT_NAME,
          content_ids: [trackingContentId],
          content_type: "product",
          currency: "BDT",
          value: getOfferValue()
        },
        {
          phone: contact.phone,
          name: contact.name,
          city: contact.city,
          value: getOfferValue()
        }
      );
    }

    var globalPhoneInput = document.querySelector('[name="phone"]');
    if (globalPhoneInput && typeof globalPhoneInput.addEventListener === "function") {
      globalPhoneInput.addEventListener("change", maybeCaptureLead);
      globalPhoneInput.addEventListener("blur", maybeCaptureLead);
    }

    if (!form) return;

    if (qtyInput) {
      qtyInput.addEventListener("input", updateTotal);
      qtyInput.addEventListener("change", updateTotal);
    }

    var errorBox = document.createElement("div");
    errorBox.id = "ayat-form-error";
    errorBox.setAttribute("role", "alert");
    errorBox.style.cssText =
      "display:none;background:#FEF2F2;border:1.5px solid #FCA5A5;color:#991B1B;border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:14.5px;font-weight:600;line-height:1.5;";

    var submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
    if (submitBtn && submitBtn.parentNode) {
      submitBtn.parentNode.insertBefore(errorBox, submitBtn);
    } else {
      form.appendChild(errorBox);
    }

    function showError(msg) {
      errorBox.textContent = msg;
      errorBox.style.display = "block";
      errorBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    function clearError() {
      errorBox.textContent = "";
      errorBox.style.display = "none";
    }

    var LOCK_STORAGE_KEY = "ayat_order_lock";
    var LOCK_DURATION_MS = 60 * 60 * 1000;
    var DUPLICATE_LOCK_MSG =
      "⚠️ আপনি সম্প্রতি একটি অর্ডার করেছেন। অনুগ্রহ করে ১ ঘণ্টা পরে আবার চেষ্টা করুন।";

    function isOrderLocked() {
      try {
        var raw = window.localStorage.getItem(LOCK_STORAGE_KEY);
        if (!raw) return false;
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed.expiresAt === "number" && Date.now() < parsed.expiresAt) {
          return true;
        }
        window.localStorage.removeItem(LOCK_STORAGE_KEY);
      } catch (_err) {
        // ignore storage errors
      }
      return false;
    }

    function setOrderLock() {
      try {
        window.localStorage.setItem(
          LOCK_STORAGE_KEY,
          JSON.stringify({ expiresAt: Date.now() + LOCK_DURATION_MS })
        );
      } catch (_err) {
        // ignore storage errors
      }
    }

    var activeIdempotencyKey = generateId("idem");
    var activeEventId = generateId("evt");

    form.addEventListener("input", function () {
      clearError();
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (state.submitting) return;
      clearError();

      var hpInput = form.querySelector('[name="honeypot"]');
      if (hpInput && hpInput.value && hpInput.value.trim().length > 0) {
        return;
      }

      if (isOrderLocked()) {
        showError(DUPLICATE_LOCK_MSG);
        return;
      }

      var nameInput = form.querySelector('[name="customer_name"]');
      var phoneInput = form.querySelector('[name="phone"]');
      var districtInput = form.querySelector('[name="district"]');
      var upazilaInput = form.querySelector('[name="upazila"]');
      var addressInput = form.querySelector('[name="full_address"]');
      var noteInput = form.querySelector('[name="note"]');

      var customerName = nameInput ? nameInput.value.trim() : "";
      var rawPhone = phoneInput ? phoneInput.value.trim() : "";
      var normalizedPhone = normalizePhone(rawPhone);
      var district = districtInput ? districtInput.value.trim() : "";
      var upazila = upazilaInput ? upazilaInput.value.trim() : "";
      var fullAddress = addressInput ? addressInput.value.trim() : "";
      var note = noteInput ? noteInput.value.trim() : "";
      var qty = qtyInput ? getQty() : 1;

      if (customerName.length < 2) {
        showError("অনুগ্রহ করে আপনার পূর্ণ নাম লিখুন (কমপক্ষে ২ অক্ষর)।");
        if (nameInput) nameInput.focus();
        return;
      }
      if (!normalizedPhone) {
        showError("অনুগ্রহ করে সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।");
        if (phoneInput) phoneInput.focus();
        return;
      }
      if (fullAddress.length < 4) {
        showError("অনুগ্রহ করে ডেলিভারির সম্পূর্ণ ঠিকানা লিখুন।");
        if (addressInput) addressInput.focus();
        return;
      }

      var maxAllowed = state.product && state.product.max_qty ? state.product.max_qty : 5;
      if (qty < 1 || qty > maxAllowed) {
        showError("পরিমাণ ১ থেকে " + toBangla(maxAllowed) + " এর মধ্যে হতে হবে।");
        if (qtyInput) qtyInput.focus();
        return;
      }

      state.submitting = true;
      var originalBtnHtml = submitBtn ? submitBtn.innerHTML : "";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.style.opacity = "0.75";
        submitBtn.style.cursor = "not-allowed";
        if (submitBtn.tagName === "INPUT") {
          submitBtn.value = "অর্ডার পাঠানো হচ্ছে...";
        } else {
          submitBtn.textContent = "অর্ডার পাঠানো হচ্ছে...";
        }
      }

      var payload = {
        product_slug: productSlug,
        customer_name: customerName,
        phone: normalizedPhone,
        full_address: fullAddress,
        quantity: qty,
        idempotency_key: activeIdempotencyKey,
        event_id: activeEventId,
        fbp: metaIds.fbp || getCookie("_fbp") || undefined,
        fbc: metaIds.fbc || getCookie("_fbc") || undefined,
        event_source_url: window.location.href,
        honeypot: hpInput ? hpInput.value : ""
      };

      try {
        var qs = new URLSearchParams(window.location.search || "");
        var fbclidParam = qs.get("fbclid") || metaIds.fbclid;
        var utmSourceParam = qs.get("utm_source");
        var utmMediumParam = qs.get("utm_medium");
        var utmCampaignParam = qs.get("utm_campaign");
        if (fbclidParam && fbclidParam.trim()) payload.fbclid = fbclidParam.trim();
        if (utmSourceParam && utmSourceParam.trim()) payload.utm_source = utmSourceParam.trim();
        if (utmMediumParam && utmMediumParam.trim()) payload.utm_medium = utmMediumParam.trim();
        if (utmCampaignParam && utmCampaignParam.trim()) payload.campaign_id = utmCampaignParam.trim();
      } catch (_err) {
        // ignore URLSearchParams errors
      }

      if (districtInput && district) {
        payload.district = district;
      }
      if (upazilaInput && upazila) {
        payload.upazila = upazila;
      }
      if (noteInput && note) {
        payload.note = note;
      }

      fetch(apiBase + "/api/orders", {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      })
        .then(function (res) {
          return res.text().then(function (text) {
            var body = null;
            try {
              body = text ? JSON.parse(text) : null;
            } catch (_err) {
              body = null;
            }
            return { ok: res.ok, status: res.status, body: body };
          });
        })
        .then(function (result) {
          if (!result.ok || !result.body || !result.body.success) {
            var fallbackMsg =
              result.status === 429 || result.status === 409
                ? DUPLICATE_LOCK_MSG
                : "অর্ডার সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।";
            var errMsg = (result.body && result.body.error) || fallbackMsg;
            throw new Error(errMsg);
          }

          var data = result.body;
          var serverEventId = data.event_id || activeEventId;
          var serverQty = Number(data.quantity) || qty;
          setOrderLock();

          var storageKey = "ayat_fbq_sent_" + serverEventId;
          var alreadySent = false;
          try {
            alreadySent = Boolean(state.firedEvents[serverEventId] || window.sessionStorage.getItem(storageKey));
          } catch (_err) {
            alreadySent = Boolean(state.firedEvents[serverEventId]);
          }

          if (!data.deduplicated && !alreadySent && typeof window.fbq === "function") {
            state.firedEvents[serverEventId] = true;
            try {
              window.sessionStorage.setItem(storageKey, "1");
            } catch (_err) {
              // ignore storage errors
            }
            window.fbq(
              "track",
              "Purchase",
              {
                value: data.total_amount,
                currency: data.currency || "BDT",
                content_ids: [trackingContentId],
                content_type: "product",
                num_items: serverQty
              },
              { eventID: serverEventId }
            );
          }

          var whatsappIconSvg =
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true" style="flex-shrink:0;">' +
            '<path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>' +
            '</svg>';

          var confirmation = document.createElement("div");
          confirmation.id = "ayat-order-confirmation";
          confirmation.style.cssText =
            "background:#FFFFFF;border:2px solid #138B89;border-radius:20px;padding:24px 18px;text-align:center;box-shadow:0 16px 40px rgba(16,51,75,0.18);";
          confirmation.innerHTML =
            '<div style="width:58px;height:58px;border-radius:50%;background:#E6F6F5;color:#138B89;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;font-size:30px;font-weight:800;">✓</div>' +
            '<h3 style="margin:0 0 8px;font-size:22px;font-weight:800;color:#10334B;line-height:1.3;">আলহামদুলিল্লাহ! আপনার অর্ডারটি সম্পন্ন হয়েছে</h3>' +
            '<p style="margin:0 0 14px;font-size:15px;color:#33495D;line-height:1.5;">আমাদের প্রতিনিধি শীঘ্রই কনফার্মেশনের জন্য আপনার নম্বরে কল করবেন।</p>' +
            '<div style="background:#F3F8FA;border:1px solid #CFE3EC;border-radius:14px;padding:12px 14px;margin-bottom:14px;">' +
            '<div style="font-size:13.5px;color:#4A6073;margin-bottom:4px;">অর্ডার নম্বর</div>' +
            '<div style="font-size:22px;font-weight:800;color:#10334B;letter-spacing:0.5px;">' + escapeHtml(data.order_number) + '</div>' +
            '<div style="font-size:15px;font-weight:700;color:#138B89;margin-top:6px;">মোট ক্যাশ অন ডেলিভারি: ' + escapeHtml(formatBdt(data.total_amount)) + '</div>' +
            '</div>' +
            '<p style="margin:0;font-size:14.5px;color:#10334B;line-height:1.6;">যেকোনো প্রয়োজনে হেল্পলাইন: <a href="tel:' + HELPLINE + '" style="font-weight:800;color:#138B89;text-decoration:underline;">' + HELPLINE + '</a></p>' +
            '<div style="background:#ECFDF5;border:1.5px solid #A7F3D0;border-radius:14px;padding:18px 16px;margin-top:16px;text-align:center;">' +
            '<div style="font-size:17px;font-weight:700;color:#064E3B;margin:0 0 8px;line-height:1.4;">কানের যত্ন ও ডিভাইস ব্যবহারের নিয়মিত টিপস পেতে যুক্ত থাকুন!</div>' +
            '<p style="font-size:14px;line-height:1.65;color:#065F46;margin:0 0 16px;">আপনার হিয়ারিং ডিভাইসটি দীর্ঘদিন ভালো রাখতে, ব্যাটারি ব্যাকআপ ঠিক রাখতে এবং দৈনন্দিন শ্রবণ সুরক্ষার সহজ পরামর্শ পেতে এখনই আমাদের অফিশিয়াল WhatsApp চ্যানেলে জয়েন করুন।</p>' +
            '<a id="ayat-wa-channel-btn" href="' + escapeHtml(whatsappChannelUrl) + '" target="_blank" rel="noopener noreferrer" style="display:flex;align-items:center;justify-content:center;gap:10px;width:100%;box-sizing:border-box;padding:15px 20px;background:#16A34A;color:#FFFFFF;font-size:16px;font-weight:700;border-radius:12px;text-decoration:none;box-shadow:0 4px 14px rgba(22,163,74,0.3);transition:background-color 0.2s ease;">' +
            whatsappIconSvg +
            '<span>WhatsApp চ্যানেলে জয়েন করুন</span>' +
            '</a>' +
            '</div>';

          var waBtn = confirmation.querySelector("#ayat-wa-channel-btn");
          if (waBtn) {
            waBtn.addEventListener("mouseenter", function () {
              waBtn.style.backgroundColor = "#15803D";
            });
            waBtn.addEventListener("mouseleave", function () {
              waBtn.style.backgroundColor = "#16A34A";
            });
          }

          form.parentNode.replaceChild(confirmation, form);
          confirmation.scrollIntoView({ behavior: "smooth", block: "center" });
        })
        .catch(function (err) {
          state.submitting = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.style.opacity = "1";
            submitBtn.style.cursor = "pointer";
            if (submitBtn.tagName === "INPUT") {
              submitBtn.value = "অর্ডার কনফার্ম করুন";
            } else {
              submitBtn.innerHTML = originalBtnHtml;
            }
          }
          showError(
            (err && err.message) ||
              "অর্ডার পাঠাতে সমস্যা হয়েছে। আবার চেষ্টা করুন অথবা " + HELPLINE + " নম্বরে কল করুন।"
          );
        });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
`;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreflight(request);
}

export async function GET(request: NextRequest) {
  const configuredWhatsappUrl =
    stripWrappingQuotes(process.env.NEXT_PUBLIC_WHATSAPP_CHANNEL_URL) ||
    FALLBACK_WHATSAPP_CHANNEL_URL;
  const scriptBody = buildConnectorScript(configuredWhatsappUrl);

  const headers = new Headers({
    "Content-Type": "application/javascript; charset=utf-8",
    "Cache-Control": "public, max-age=0, must-revalidate",
  });
  applyCorsHeaders(headers, request);
  return new NextResponse(scriptBody, {
    status: 200,
    headers,
  });
}
