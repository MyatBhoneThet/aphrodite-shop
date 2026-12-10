// These persisted names identify lists used by earlier migrations and sheet syncs.
export const SHEET_WHOLESALE_LIST = "Sheet B2B (MMK)";
export const LEGACY_B2B_LIST = "Sheet B2B Prices (MMK)";
export const WHOLESALE_PERCENT_LIST = "B2B Wholesale (% off retail)";

export function wholesalePriceListName(name: string) {
  if (name === SHEET_WHOLESALE_LIST) return "Sheet Wholesale (MMK)";
  if (name === WHOLESALE_PERCENT_LIST) return "Wholesale (% off retail)";
  return name;
}
