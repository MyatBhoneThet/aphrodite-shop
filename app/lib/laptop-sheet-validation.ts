export function isSheetUnitAvailable(status: unknown, quantity: unknown) {
  return String(status ?? "").trim().toUpperCase() === "Y" &&
    String(quantity ?? "").trim() === "1";
}

export function isSheetUnitUpcoming(status: unknown, quantity: unknown) {
  return String(status ?? "").trim().toUpperCase() === "UP" &&
    String(quantity ?? "").trim() === "1";
}

/** Keep legacy P rows addressable by their existing arrival keys during sync. */
export function isSheetUnitArrival(status: unknown, quantity: unknown) {
  return /^(P|UP)$/i.test(String(status ?? "").trim()) && String(quantity ?? "").trim() === "1";
}

export function normalizeLaptopHeader(value: unknown) {
  const header = String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  switch (header) {
    case "s_n": return "sn";
    case "in_stk": return "in_stock_status";
    case "closing_stock_qty": return "qty";
    case "classicification": return "classification";
    case "specs_details": return "specs_detail";
    case "retail_price": return "retail_price_mmk";
    case "wholesale_price_mmk": return "wholesale_si_price_update";
    default: return header;
  }
}

export function normalizeLaptopHeaders(row: unknown[]) {
  const headers = Array.from(row, normalizeLaptopHeader);
  const serialColumn = headers.indexOf("sn");
  if (serialColumn > 0 && !headers.includes("code") &&
      headers.includes("model_no") && headers.includes("in_stock_status") &&
      (!headers[serialColumn - 1] || headers[serialColumn - 1] === "pur_no")) {
    headers[serialColumn - 1] = "code";
  }
  return headers;
}

/** Invalid physical identities are quarantined without altering workbook cells. */
export function quarantineLaptopRows(values: unknown[][]) {
  const clean = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ");
  const normalized = (value: unknown) => clean(value).toLowerCase();
  const headerIndex = values.slice(0, 20).findIndex(row => {
    const names = normalizeLaptopHeaders(row);
    return names.includes("code") && names.includes("sn") && names.includes("qty");
  });
  if (headerIndex < 0) return { values, skippedRows: [] as { rowNumber: number; reason: string }[] };
  const headers = normalizeLaptopHeaders(values[headerIndex]);
  const column = (name: string) => headers.indexOf(name);
  const rows = values.slice(headerIndex + 1).map((cells, i) => ({ cells, rowNumber: headerIndex + i + 2 })).filter(row => clean(row.cells[column("model")]) || clean(row.cells[column("model_no")]));
  const statusIndex = column("in_stock_status");
  const excluded = new Map<number, string>();
  const codes = new Map<string, typeof rows>();
  const serials = new Map<string, typeof rows>();
  for (const row of rows) {
    const code = normalized(row.cells[column("code")]), sn = normalized(row.cells[column("sn")]);
    const qty = clean(row.cells[column("qty")]);
    if (!code) excluded.set(row.rowNumber, "Missing Code");
    if (!sn && !isSheetUnitArrival(row.cells[statusIndex], qty)) excluded.set(row.rowNumber, "Missing S/N");
    else if (/^(accessories|purchase return|no$|n\/a$|nil$|pending$|promo$)/.test(sn)) excluded.set(row.rowNumber, "Notes or placeholder in S/N");
    if (qty !== "0" && qty !== "1") excluded.set(row.rowNumber, "Qty must be 0 or 1");
    if (code) codes.set(code, [...(codes.get(code) ?? []), row]);
    if (sn) serials.set(sn, [...(serials.get(sn) ?? []), row]);
  }
  for (const group of codes.values()) if (group.length > 1) {
    for (const row of group) excluded.set(row.rowNumber, "Duplicate purchase code");
  }
  for (const group of serials.values()) {
    const valid = group.filter(row => !excluded.has(row.rowNumber));
    if (valid.length < 2) continue;
    const active = valid.filter(row => statusIndex < 0
      ? clean(row.cells[column("qty")]) === "1"
      : isSheetUnitAvailable(row.cells[statusIndex], row.cells[column("qty")]));
    if (active.length > 1) {
      for (const row of valid) excluded.set(row.rowNumber, "S/N assigned to multiple available rows");
      continue;
    }
    const keep = active[0] ?? valid[valid.length - 1];
    for (const row of valid) if (row !== keep) excluded.set(row.rowNumber, "Historical repeat of S/N; current or latest row retained");
  }
  return {
    values: values.map((row, i) => excluded.has(i + 1) ? [] : row),
    skippedRows: [...excluded].sort((a,b) => a[0] - b[0]).map(([rowNumber, reason]) => ({ rowNumber, reason })),
  };
}
