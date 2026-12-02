import type { AdminOrderListItem } from "@/lib/admin-orders";
import {
  formatBdtEnglish,
  formatDhakaDateTime,
  formatRegionLine,
} from "@/lib/format";

export function CourierInvoiceContent({ order }: { order: AdminOrderListItem }) {
  const region = formatRegionLine(order.upazila, order.district);

  return (
    <div className="rounded-xl border-2 border-[#10334B] bg-white p-5 text-[#102A3D]">
      <div className="flex items-start justify-between border-b-2 border-[#10334B] pb-3">
        <div>
          <div className="text-lg font-extrabold tracking-tight text-[#10334B]">
            AYAT HEARING CARE
          </div>
          <div className="text-xs font-semibold text-[#138B89]">
            Better Hearing, Better Life
          </div>
          <div className="mt-1 text-xs font-bold text-[#10334B]">
            Helpline: 01402038494
          </div>
        </div>
        <div className="text-right">
          <div className="inline-block rounded-md bg-[#10334B] px-2.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#F5B735]">
            COD Courier Slip
          </div>
          <div className="mt-1.5 text-base font-extrabold text-[#10334B]">
            {order.order_number}
          </div>
          <div className="text-[11px] text-slate-500">
            {formatDhakaDateTime(order.created_at)}
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-[#F3F8FA] p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Recipient Details
          </div>
          <div className="mt-1 text-sm font-bold text-[#10334B]">
            {order.customer_name}
          </div>
          <div className="text-sm font-extrabold text-[#138B89]">{order.phone}</div>
          <div className="mt-1 text-xs leading-relaxed text-slate-700">
            {order.full_address}
          </div>
          {region && (
            <div className="mt-1 text-xs font-semibold text-[#10334B]">
              {region}
            </div>
          )}
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-[#F3F8FA] p-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Parcel Summary
            </div>
            <div className="mt-1 text-sm font-bold text-[#10334B]">
              {order.product_name}
            </div>
            <div className="mt-1 flex justify-between text-xs text-slate-600">
              <span>Unit Price × Qty</span>
              <span className="font-semibold">
                {formatBdtEnglish(order.unit_price)} × {order.quantity}
              </span>
            </div>
            <div className="mt-0.5 flex justify-between text-xs text-slate-600">
              <span>Delivery Charge</span>
              <span className="font-semibold">
                {order.delivery_charge <= 0
                  ? "FREE"
                  : formatBdtEnglish(order.delivery_charge)}
              </span>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between rounded-md bg-[#10334B] px-3 py-2 text-white">
            <span className="text-xs font-bold uppercase tracking-wider">
              COD Payable
            </span>
            <span className="text-base font-extrabold text-[#F5B735]">
              {formatBdtEnglish(order.total_amount)}
            </span>
          </div>
        </div>
      </div>

      {order.note && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span className="font-bold">Customer Note:</span> {order.note}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between border-t border-dashed border-slate-300 pt-2.5 text-[11px] text-slate-500">
        <span>Check parcel in front of delivery agent before payment.</span>
        <span className="font-semibold text-[#10334B]">ayathearingcare.com</span>
      </div>
    </div>
  );
}
