import type { Metadata } from "next";
import { ShieldCheck, Phone, Lock, Truck, MessageSquare, Globe } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy Policy | AYAT Hearing Care",
  description:
    "Privacy Policy for AYAT Hearing Care (ayathearingcare.com) — how we protect customer contact, delivery, and WhatsApp order support information.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#F3F8FA] text-[#102A3D]">
      {/* Brand Header */}
      <header className="border-b border-[#D7E6EE] bg-[#10334B] text-white">
        <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#138B89] text-white shadow-inner">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight sm:text-xl">
                AYAT Hearing Care
              </h1>
              <p className="text-xs text-[#B8D4E3]">
                Better Hearing, Better Life · ayathearingcare.com
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href="tel:01402038494"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 font-semibold text-white transition hover:bg-white/20"
            >
              <Phone className="h-3.5 w-3.5 text-[#F5B735]" />
              <span>Helpline: 01402-038494</span>
            </a>
            <a
              href="https://ayathearingcare.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#138B89] px-3 py-2 font-semibold text-white transition hover:bg-[#0E6E6C]"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Visit Store</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="rounded-2xl border border-[#DCE8EE] bg-white p-5 shadow-xs sm:p-8">
          <div className="border-b border-[#E7F0F5] pb-5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-[#0F766E] ring-1 ring-teal-200">
              <Lock className="h-3.5 w-3.5" />
              <span>গোপনীয়তা নীতিমালা · Privacy Policy</span>
            </span>
            <h2 className="mt-3 text-2xl font-extrabold text-[#10334B] sm:text-3xl">
              Privacy Policy &amp; Customer Data Protection
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              AYAT Hearing Care (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) respects your privacy and is committed to safeguarding the personal information you share when ordering hearing care products or contacting us via our website (
              <span className="font-semibold text-[#10334B]">ayathearingcare.com</span>
              ) and official WhatsApp support channel.
            </p>
            <p className="mt-1.5 text-xs font-medium text-slate-500">
              Last Updated: December 2026
            </p>
          </div>

          <div className="mt-6 space-y-7 text-sm leading-relaxed text-slate-700">
            {/* Section 1 */}
            <section className="space-y-2.5">
              <h3 className="flex items-center gap-2 text-base font-extrabold text-[#10334B]">
                <Truck className="h-4 w-4 shrink-0 text-[#138B89]" />
                <span>১. আমরা কী কী তথ্য সংগ্রহ করি / Information We Collect</span>
              </h3>
              <p>
                আপনার ক্যাশ-অন-ডেলিভারি (COD) অর্ডার সম্পন্ন করতে এবং কুরিয়ারের মাধ্যমে পণ্য পৌঁছে দিতে আমরা শুধুমাত্র প্রয়োজনীয় তথ্য সংগ্রহ করি:
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>Customer Name (গ্রাহকের নাম):</strong> অর্ডার কনফার্মেশন এবং ডেলিভারি ইনভয়েস প্রস্তুত করার জন্য।
                </li>
                <li>
                  <strong>Mobile Phone Number (মোবাইল নম্বর):</strong> অর্ডার যাচাই, কুরিয়ার ডেলিভারি আপডেট এবং রিপ্লেসমেন্ট গ্যারান্টি সাপোর্টের জন্য।
                </li>
                <li>
                  <strong>Delivery Address (ডেলিভারি ঠিকানা):</strong> বাংলাদেশের যেকোনো প্রান্তে আপনার বাসা বা অফিসে পণ্য পৌঁছে দেওয়ার জন্য।
                </li>
                <li>
                  <strong>WhatsApp Messages (হোয়াটসঅ্যাপ মেসেজ):</strong> আপনি যখন আমাদের অফিসিয়াল WhatsApp নম্বরে অর্ডার বা পণ্যের সহায়তার জন্য মেসেজ করেন, তখন শুধুমাত্র কাস্টমার সাপোর্ট ও অর্ডার প্রসেসিংয়ের জন্য কথোপকথন সংরক্ষিত হয়।
                </li>
              </ul>
            </section>

            {/* Section 2 */}
            <section className="space-y-2.5">
              <h3 className="flex items-center gap-2 text-base font-extrabold text-[#10334B]">
                <MessageSquare className="h-4 w-4 shrink-0 text-[#138B89]" />
                <span>২. তথ্যের ব্যবহার ও সুরক্ষা / How We Use &amp; Protect Data</span>
              </h3>
              <p>
                Collected customer data and WhatsApp order messages are used strictly for:
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Confirming and fulfilling your hearing device orders across Bangladesh.</li>
                <li>Coordinating Cash-on-Delivery parcel handoff with authorized local courier partners.</li>
                <li>Providing product usage guidance, warranty replacement support, and responding to customer inquiries.</li>
                <li>Measuring aggregated advertising effectiveness through Meta Conversions API using industry-standard cryptographic hashing (SHA-256) for phone identifiers.</li>
              </ul>
            </section>

            {/* Section 3 */}
            <section className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-[#064E3B]">
              <h3 className="text-base font-extrabold">
                ৩. তৃতীয় পক্ষের কাছে তথ্য বিক্রি না করার অঙ্গীকার / No Third-Party Data Selling
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed">
                <strong>AYAT Hearing Care কখনোই গ্রাহকের নাম, মোবাইল নম্বর, ঠিকানা বা WhatsApp চ্যাট কোনো তৃতীয় পক্ষ, বিজ্ঞাপনদাতা বা ডেটা ব্রোকারের কাছে বিক্রি, ভাড়া বা হস্তান্তর করে না।</strong> শুধুমাত্র আপনার পণ্য ডেলিভারির প্রয়োজনে কুরিয়ার সার্ভিসের সাথে নাম, ফোন ও ঠিকানা শেয়ার করা হয়।
              </p>
            </section>

            {/* Section 4 */}
            <section className="space-y-2.5">
              <h3 className="text-base font-extrabold text-[#10334B]">
                ৪. তথ্য সংরক্ষণ ও মুছে ফেলার অনুরোধ / Data Retention &amp; Deletion Requests
              </h3>
              <p>
                We retain order and support records only as long as necessary to fulfill deliveries, honor our replacement warranty, and meet accounting obligations. You may request access to, correction of, or deletion of your personal contact and WhatsApp conversation records at any time by contacting our helpline.
              </p>
            </section>

            {/* Section 5 */}
            <section className="rounded-xl border border-[#DCE8EE] bg-[#F8FBFD] p-4">
              <h3 className="text-base font-extrabold text-[#10334B]">
                ৫. যোগাযোগ / Contact Us
              </h3>
              <div className="mt-2 space-y-1 text-sm text-slate-700">
                <p>
                  <strong>Organization:</strong> AYAT Hearing Care
                </p>
                <p>
                  <strong>Website:</strong>{" "}
                  <a
                    href="https://ayathearingcare.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#138B89] hover:underline"
                  >
                    https://ayathearingcare.com
                  </a>
                </p>
                <p>
                  <strong>Customer Helpline:</strong>{" "}
                  <a
                    href="tel:01402038494"
                    className="font-semibold text-[#138B89] hover:underline"
                  >
                    01402-038494
                  </a>
                </p>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
