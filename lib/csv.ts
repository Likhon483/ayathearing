export interface CourierCsvOrderRow {
  order_number: string;
  customer_name: string;
  phone: string;
  full_address: string;
  district: string;
  upazila: string;
  total_amount: number;
  product_name: string;
  quantity: number;
  note: string | null;
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  let value = raw === null || raw === undefined ? "" : String(raw);
  // Neutralize spreadsheet formula injection characters
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildCourierCsv(rows: CourierCsvOrderRow[]): string {
  const headers = [
    "Invoice",
    "Recipient Name",
    "Recipient Phone",
    "Recipient Address",
    "District",
    "Upazila",
    "COD Amount",
    "Product",
    "Qty",
    "Note",
  ];

  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) =>
      [
        row.order_number,
        row.customer_name.trim(),
        row.phone.trim(),
        row.full_address.trim(),
        row.district?.trim() || "",
        row.upazila?.trim() || "",
        row.total_amount,
        row.product_name.trim(),
        row.quantity,
        row.note?.trim() || "",
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ];

  // UTF-8 BOM ensures Excel/Bangla characters render cleanly on Windows
  return `\uFEFF${lines.join("\r\n")}`;
}
