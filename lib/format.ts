const BANGLA_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"] as const;

export function toBanglaDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => {
    const idx = Number(digit);
    return BANGLA_DIGITS[idx] ?? digit;
  });
}

export function formatBdtEnglish(amount: number): string {
  return `৳${amount.toLocaleString("en-US")}`;
}

export function formatBdtBangla(amount: number): string {
  const formatted = amount.toLocaleString("en-IN");
  return `৳${toBanglaDigits(formatted)}`;
}

export function formatDeliveryBangla(deliveryCharge: number): string {
  if (deliveryCharge <= 0) {
    return "ফ্রি";
  }
  return formatBdtBangla(deliveryCharge);
}

export function formatDhakaDateTime(dateInput: Date | string): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatRegionLine(
  upazila?: string | null,
  district?: string | null,
): string {
  return [upazila?.trim() ?? "", district?.trim() ?? ""]
    .filter((part) => part.length > 0)
    .join(", ");
}
