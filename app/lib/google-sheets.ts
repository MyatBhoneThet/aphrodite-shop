import { classifyLaptopCondition, normalizeLaptopCondition, PRODUCT_GRADES } from "./product-grades";
import { isSheetUnitArrival, isSheetUnitAvailable, isSheetUnitUpcoming, normalizeLaptopHeaders, quarantineLaptopRows } from "./laptop-sheet-validation";
import { createHash, createSign } from "crypto";
import { isStorefrontProductAvailable, type Product, type ProductType } from "../data/products";
import { badRequest, conflict } from "./errors";
import { parsePromotionDate, type Promotion } from "./promotions";

type SheetsValueRange = {
  range?: string;
  values?: unknown[][];
};

type SheetsBatchGetResponse = {
  valueRanges?: SheetsValueRange[];
};

export type ProductionSheetName = "Laptops" | "Accessories" | "PC Parts";
type InventoryTab = ProductionSheetName | "Used Laptop";
type SheetTab = { title: string; sheetId?: number; columnCount?: number };
type StockRow = { row: number; quantity: number; tab?: "Used Laptop" };

export type LaptopSheetUnit = StockRow & { key: string; code: string; serialNumber: string };

/** Retry database-reserved unit changes after a prior sheet write failed. */
export async function writePendingLaptopUnits(units: (LaptopSheetUnit & { pending_quantity?: number })[]) {
  const pending = units.filter(unit => unit.pending_quantity === 0 || unit.pending_quantity === 1);
  if (!pending.length) return;
  const { spreadsheetId } = getGoogleSheetsConfig();
  const values = await fetchProductsSheet();
  const current = new Map(values.products.flatMap(product => (product.sheetUnits ?? []).map(unit => [unit.key, { ...unit, sheet: product.sourceSheet }] as const)));
  await writeQuantityCells(spreadsheetId, pending.flatMap(unit => {
    const row = current.get(unit.key);
    if (!row || row.quantity === unit.pending_quantity) return [];
    return stockCellWrites(values, row.tab ?? row.sheet, row.row, unit.pending_quantity!);
  }), "Reserved serials are safe in the database, but their sheet availability could not be updated. The next sync will retry.");
}

export type ProductSheetRow = Omit<Product, "id"> & {
  /** Compact laptop rows represent one individually identified physical unit. */
  unitInventory?: boolean;
  sheetUnits?: LaptopSheetUnit[];
  /** Undefined = legacy sheet: preserve tiers. Null = explicitly not enabled. */
  sheetWholesale?: { unitPrice: number; minQuantity: number } | null;
  /** Undefined means the source tab has no B2B column. A blank price clears the stored price. */
  sheetB2bPrice?: number | null;
  rowNumber: number;
  sourceKey: string;
  sourceSheet: ProductionSheetName;
  sourceRows: number[];
  /** Per-source-row inventory, used to write order deductions back to the
   *  workbook's quantity cells. */
  rowQuantities: StockRow[];
};

export type ProductionSkippedRow = {
  sheet: InventoryTab;
  rowNumber: number;
  reason: string;
};

export type ProductionSheetsValues = Record<ProductionSheetName, unknown[][]> &
  { tabs?: Partial<Record<ProductionSheetName, SheetTab>> };

const tokenUrl = "https://oauth2.googleapis.com/token";
// Read-write: checkout writes the reduced quantity back to the workbook.
const sheetsScope = "https://www.googleapis.com/auth/spreadsheets";
const DEFAULT_PRODUCTION_SPREADSHEET_ID =
  "1bQ3SVyRh5CD20JKCX-YWv0M30NdpTCafIfoDEI8NlN4";
// The production workbook spans several thousand inventory rows across three
// tabs, so allow enough time for one authenticated batch response.
const GOOGLE_API_TIMEOUT_MS = 30_000;
const DEFAULT_PRODUCT_IMAGE = "/products/production-placeholder.svg";

const productionSheets = ["Laptops", "Accessories", "PC Parts"] as const;
const workbookTitles = {
  Laptops: ["New & Clearance Laptops"],
  Accessories: ["Accessories"],
  "PC Parts": ["PC Component", "PC Components", "PC Parts"],
} as const;

function base64url(value: string) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function getGoogleSheetsConfig() {
  const clientEmail = process.env.GOOGLE_SHEETS_CLIENT_EMAIL;
  const privateKey = normalizePrivateKey(process.env.GOOGLE_SHEETS_PRIVATE_KEY);
  const spreadsheetId =
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() ||
    DEFAULT_PRODUCTION_SPREADSHEET_ID;

  if (!clientEmail || !privateKey) {
    throw badRequest("Google Sheets sync is not configured.");
  }

  return { clientEmail, privateKey, spreadsheetId };
}

function normalizePrivateKey(value?: string) {
  if (!value) return undefined;

  const trimmed = value.trim();
  const withoutOuterQuotes =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1)
      : trimmed;
  const privateKey = withoutOuterQuotes.replace(/\\n/g, "\n");

  if (!privateKey.includes("-----BEGIN PRIVATE KEY-----")) {
    throw badRequest(
      "GOOGLE_SHEETS_PRIVATE_KEY must be a service-account PEM private key."
    );
  }

  return privateKey;
}

function signJwt({
  clientEmail,
  privateKey,
  scope,
}: {
  clientEmail: string;
  privateKey: string;
  scope: string;
}) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: clientEmail,
      scope,
      aud: tokenUrl,
      iat: now,
      exp: now + 3600,
    })
  );
  const input = `${header}.${payload}`;
  const signature = createSign("RSA-SHA256").update(input).sign(privateKey);
  const encodedSignature = signature
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

  return `${input}.${encodedSignature}`;
}

async function getAccessToken(scope = sheetsScope) {
  const config = getGoogleSheetsConfig();
  const assertion = signJwt({ ...config, scope });
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    console.error("[google-sheets] token exchange failed", {
      status: response.status,
    });
    throw badRequest(
      "Unable to authenticate with Google Sheets. Check the service account configuration."
    );
  }

  const data = (await response.json()) as { access_token: string };
  return data.access_token;
}

import { normalizeGallery, sheetGallery, type ProductPhoto } from "./product-gallery";
import { drivePhotoKey, loadLaptopDrivePhotos, parseDrivePhotoLink } from "./laptop-drive-photos";

function getGoogleDriveReadToken() {
  return getAccessToken("https://www.googleapis.com/auth/drive.readonly");
}

function cleanText(value: unknown) {
  return String(value ?? "")
    .replace(/\u200b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHeader(value: unknown) {
  return cleanText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function parseNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.round(value) : undefined;
  }

  const text = cleanText(value);
  if (!text || /^[-–—]$/.test(text)) return undefined;

  const numberValue = Number(text.replace(/,/g, ""));
  return Number.isFinite(numberValue) ? Math.round(numberValue) : undefined;
}

function parsePrice(value: unknown) {
  const price = parseNumber(value);
  return price !== undefined && price > 0 ? price : undefined;
}

function parseQuantity(value: unknown) {
  return Math.max(0, parseNumber(value) ?? 0);
}

function parseUnitAvailability(value: unknown, row: number, sheet: ProductionSheetName = "Laptops") {
  const text = cleanText(value);
  if (text !== "0" && text !== "1") {
    throw badRequest(`${sheet} row ${row}: QTY must be 0 (out of stock) or 1 (in stock).`);
  }
  return Number(text);
}

function readStockStatusColumn(headers: string[], sheet: ProductionSheetName) {
  // The other status column contains the warehouse or delivery location.
  return requireColumn(headers, sheet, sheet === "Laptops" || headers.includes("in_stock_status") ? "in_stock_status" : "status");
}

function isModelPool(sourceKey: string) {
  return /^production:(laptops|accessories|pc-parts):pool:model:/.test(sourceKey);
}

function readLaptopWholesale(headers: string[], cells: unknown[], retail: number): ProductSheetRow["sheetWholesale"] {
  const index = requireColumn(headers, "Laptops", "wholesale_si_price_update");
  const price = parsePrice(cells[index]);
  if (!price || price > 2147483647 || retail <= 0 || price > retail) return null;
  return { unitPrice: price, minQuantity: 1 };
}

function readSheetB2bPrice(headers: string[], cells: unknown[]) {
  const index = headers.indexOf("b2b_price_update");
  if (index < 0) return undefined;
  const price = Number(cleanText(cells[index]).replace(/,/g, ""));
  return Number.isInteger(price) && price > 0 && price <= 2147483647 ? price : null;
}

function findHeaderRow(
  values: unknown[][],
  sheet: ProductionSheetName,
  requiredHeaders: string[]
) {
  const searchLimit = Math.min(values.length, 20);

  for (let index = 0; index < searchLimit; index += 1) {
    const row = values[index] ?? [];
    const names = sheet === "Laptops" ? normalizeLaptopHeaders(row) : Array.from(row, normalizeHeader);
    // The PC Component template can leave D3 blank while keeping purchase
    // codes in column D. Only infer the label for that exact column layout.
    const hasUnlabeledPcPurchaseCodes = sheet === "PC Parts"
      && !names.includes("pur_no") && names[3] === "" && names[4] === "sn"
      && names[5] === "model_no" && names[6] === "warranty"
      && ["classification", "classicification"].includes(names[7])
      && names[8] === "brand" && names[9] === "model"
      && names[11] === "in_stock_status" && names[12] === "qty";
    const headers = names.map((rawHeader, column) => {
      if (hasUnlabeledPcPurchaseCodes && column === 3) return "pur_no";
      const header = rawHeader === "s_n" ? "sn" : rawHeader === "mn" ? "model_no" : rawHeader;
      if (header === "retail_price") return "retail_price_mmk";
      if (sheet !== "Laptops" && (header === "classification" || header === "classicification")) return "category";
      if (sheet === "PC Parts" && header === "model" && !names.includes("description")) return "description";
      if (sheet === "Accessories" && ["specs_detail", "specs_details"].includes(header)) return "specs";
      if (sheet === "PC Parts" && ["specs_detail", "specs_details"].includes(header)) return "specifications";
      return header;
    });
    if (sheet === "Laptops" && headers.includes("code") && headers.includes("sn")) {
      if (requiredHeaders.every(header => header === "pur_no" || headers.includes(header))) {
        return { headers, index };
      }
    }
    if (requiredHeaders.every((header) => headers.includes(header))) {
      return { headers, index };
    }
  }

  throw badRequest(
    `${sheet}: unable to find the expected production header row (${requiredHeaders.join(
      ", "
    )}).`
  );
}

function requireColumn(
  headers: string[],
  sheet: ProductionSheetName,
  header: string
) {
  const index = headers.indexOf(header);
  if (index === -1) {
    throw badRequest(`${sheet}: required column "${header}" is missing.`);
  }
  return index;
}

function requireInventoryColumn({
  values,
  headerIndex,
  headers,
  sheet,
  directAliases,
  groupPrefixes,
  subheaderAliases,
  label,
}: {
  values: unknown[][];
  headerIndex: number;
  headers: string[];
  sheet: "Accessories" | "PC Parts";
  directAliases: string[];
  groupPrefixes: string[];
  subheaderAliases: string[];
  label: string;
}) {
  const directIndex = headers.findIndex((header) =>
    directAliases.includes(header)
  );
  if (directIndex !== -1) return directIndex;

  const groupIndex = headers.findIndex((header) =>
    groupPrefixes.some(
      (prefix) => header === prefix || header.startsWith(`${prefix}_`)
    )
  );
  const subheaders = (values[headerIndex + 1] ?? []).map(normalizeHeader);
  const nextGroupIndex = headers.findIndex(
    (header, index) => index > groupIndex && Boolean(header)
  );
  const groupEnd = nextGroupIndex === -1 ? subheaders.length : nextGroupIndex;
  const groupedIndex = subheaders.findIndex(
    (header, index) =>
      index >= groupIndex &&
      index < groupEnd &&
      subheaderAliases.includes(header)
  );

  if (groupIndex === -1 || groupedIndex === -1) {
    throw badRequest(`${sheet}: required column "${label}" is missing.`);
  }

  return groupedIndex;
}

function createSourceKey(sheet: ProductionSheetName, identity: string[]) {
  const normalizedIdentity = identity
    .map((part) => cleanText(part).toLowerCase())
    .join("\u001f");
  const digest = createHash("sha256")
    .update(normalizedIdentity)
    .digest("hex")
    .slice(0, 24);
  const sheetSlug = sheet.toLowerCase().replace(/\s+/g, "-");

  return `production:${sheetSlug}:${digest}`;
}

function findSpecPart(parts: string[], pattern: RegExp) {
  return parts.find((part) => pattern.test(part));
}

function laptopSpecifications(detail: string, warranty: string) {
  const parts = detail
    .split(detail.includes("•") ? /[•]/ : /[/]/)
    .map((part) => cleanText(part))
    .filter(Boolean);
  const cpu = findSpecPart(parts, /\b(cpu|processor)\s*:/i)
    ?? findSpecPart(parts, /\b(intel\s+core|ryzen|apple\s+m\d|snapdragon|qualcomm|mediatek|celeron|pentium)\b/i)
    ?? parts.find(part => /\b(intel|amd|apple|core)\b/i.test(part) && !/\b(graphics|gpu|geforce|radeon|iris|rtx|gtx)\b/i.test(part));
  const ram = findSpecPart(parts, /\b(ram|memory|(?:lp)?ddr\d*[a-z]*)\b/i)
    ?? findSpecPart(parts, /^\d+\s*GB$/i);
  const storage = findSpecPart(parts, /\b(ssd|hdd|nvme|storage)\b/i);
  const display = findSpecPart(parts, /\b(display|screen|inch|fhd|qhd|uhd|oled)\b/i);
  const graphics = findSpecPart(parts, /\b(graphics|gpu|geforce|radeon|iris|rtx|gtx)\b/i);

  return {
    specs: {
      ...(cpu ? { cpu } : {}),
      ...(ram ? { ram } : {}),
      ...(storage ? { storage } : {}),
      ...(display ? { display } : {}),
      ...(detail ? { detail } : {}),
    },
    fullSpecs: {
      ...(cpu ? { processor: cpu } : {}),
      ...(ram ? { ram } : {}),
      ...(storage ? { storage } : {}),
      ...(display ? { display } : {}),
      ...(graphics ? { graphics } : {}),
      ...(warranty ? { warranty } : {}),
      ...(detail ? { detail } : {}),
    },
  } satisfies Pick<Product, "specs" | "fullSpecs">;
}

function detailSpecifications(detail: string, warranty = "") {
  return {
    specs: detail ? { detail } : {},
    fullSpecs: {
      ...(warranty ? { warranty } : {}),
      ...(detail ? { detail } : {}),
    },
  } satisfies Pick<Product, "specs" | "fullSpecs">;
}

export function readSheetWholesale(headers: string[], cells: unknown[], retail: number): ProductSheetRow["sheetWholesale"] {
  const index = headers.indexOf("wholesale_price_mmk");
  if (index < 0) return undefined;
  const price = parsePrice(cells[index]);
  const minimum = Number(cells[headers.indexOf("wholesale_min_qty")]);
  const status = cleanText(cells[headers.indexOf("wholesale_status")]).toLowerCase();
  if (status !== "enabled" || !price || retail <= 0 || price > retail || !Number.isInteger(price) || price > 2147483647 || !Number.isInteger(minimum) || minimum < 3 || minimum > 10000) return null;
  return { unitPrice: price, minQuantity: minimum };
}

export function readSheetPromotion(headers: string[], cells: unknown[], retail: number): Promotion | null {
  const price = Number(cleanText(cells[headers.indexOf("promo_price_mmk")]).replace(/,/g, ""));
  if (!Number.isFinite(retail) || retail <= 0 || price <= 0 || !Number.isInteger(price) || price >= retail || price > 2147483647) return null;
  const startsAt = parsePromotionDate(cells[headers.indexOf("promo_start")]);
  const endsAt = parsePromotionDate(cells[headers.indexOf("promo_end")]);
  if (startsAt === undefined || endsAt === undefined || (startsAt && endsAt && endsAt <= startsAt)) return null;
  return { price, startsAt, endsAt };
}

function productRow({
  rowNumber,
  sourceKey,
  sourceSheet,
  name,
  type,
  category,
  brand,
  price,
  stockQuantity,
  specs,
  fullSpecs,
  sheetWholesale,
  sheetB2bPrice,
}: {
  rowNumber: number;
  sourceKey: string;
  sourceSheet: ProductionSheetName;
  name: string;
  type: ProductType;
  category: string;
  brand: string;
  price: number;
  stockQuantity: number;
  specs: Product["specs"];
  fullSpecs: Product["fullSpecs"];
  sheetWholesale?: ProductSheetRow["sheetWholesale"];
  sheetB2bPrice?: number | null;
}): ProductSheetRow {
  return {
    rowNumber,
    sourceRows: [rowNumber],
    rowQuantities: [{ row: rowNumber, quantity: stockQuantity }],
    sourceKey,
    sourceSheet,
    sheetWholesale,
    sheetB2bPrice,
    name,
    type,
    category,
    brand,
    price,
    image: normalizeGallery(fullSpecs.gallery)[0]?.url ?? DEFAULT_PRODUCT_IMAGE,
    stock: stockQuantity > 0 ? "In Stock" : "Out of Stock",
    stockQuantity,
    specs,
    fullSpecs,
  };
}

function parseLaptops(values: unknown[][]) {
  const sheet: ProductionSheetName = "Laptops";
  const { headers, index: headerIndex } = findHeaderRow(values, sheet, [
    "pur_no",
    "brand",
    "model",
    "qty",
  ]);
  const brandIndex = requireColumn(headers, sheet, "brand");
  const modelNumberIndex = requireColumn(headers, sheet, "model_no");
  const modelIndex = requireColumn(headers, sheet, "model");
  const specsIndex = requireColumn(headers, sheet, "specs_detail");
  const warrantyIndex = requireColumn(headers, sheet, "warranty");
  const quantityIndex = requireColumn(headers, sheet, "qty");
  const retailMmkIndex = requireColumn(headers, sheet, "retail_price_mmk");
  const unitInventory = headers.includes("code") && headers.includes("sn");
  const stockStatusColumn = unitInventory ? readStockStatusColumn(headers, sheet) : undefined;
  const identities = new Set<string>();
  const codes = new Set<string>();
  const serials = new Set<string>();
  const rows: SheetSourceRow[] = [];

  values.slice(headerIndex + 1).forEach((cells, offset) => {
    const rowNumber = headerIndex + offset + 2;
    const name = cleanText(cells[modelIndex]) || cleanText(cells[modelNumberIndex]);

    if (!name) return;

    // An explicit MMK column is authoritative. Blank/invalid means awaiting
    // pricing, NOT fallback to placeholder costs and NOT a free product.
    const price = parsePrice(cells[retailMmkIndex]) ?? 0;

    const brand = cleanText(cells[brandIndex]) || "Unknown";
    const modelNumber = cleanText(cells[modelNumberIndex]);
    const detail = cleanText(cells[specsIndex]);
    const warranty = cleanText(cells[warrantyIndex]);
    const quantity = unitInventory ? parseUnitAvailability(cells[quantityIndex], rowNumber) : parseQuantity(cells[quantityIndex]);
    const stockStatus = stockStatusColumn === undefined ? "" : cleanText(cells[stockStatusColumn]).toUpperCase();
    const stockQuantity = unitInventory ? Number(isSheetUnitAvailable(stockStatus, quantity)) : quantity;
    const code = cleanText(cells[headers.indexOf("code")]);
    const serial = cleanText(cells[headers.indexOf("sn")]);
    const arrival = isSheetUnitArrival(stockStatus, quantity);
    if (unitInventory && (!code || (!serial && !arrival))) {
      throw badRequest(`Laptops row ${rowNumber}: Code and SN are required for each laptop.`);
    }
    const unitKey = createSourceKey(sheet, [code, serial]).replace("production:laptops:", "production:laptops:unit:");
    const condition = cleanText(cells[headers.indexOf("grade")]) ||
      cleanText(cells[headers.indexOf("condition")]) ||
      cleanText(cells[headers.indexOf("classification")]);
    const legacyKey = unitInventory
      ? createSourceKey(sheet, [brand, modelNumber || name, condition, warranty, specFingerprint(detail)]).replace("production:laptops:", "production:laptops:pool:")
      : createSourceKey(sheet, [brand, modelNumber || name]);
    const sourceKey = unitInventory && (modelNumber || (arrival && !serial))
      ? createSourceKey(sheet, [brand, name.normalize("NFKC").replace(/[\p{P}\s]+/gu, ""), modelNumber || "arrival-" + code]).replace("production:laptops:", "production:laptops:pool:model:")
      : legacyKey;
    if (unitInventory && (identities.has(unitKey) || codes.has(code.toLowerCase()) || (serial && serials.has(serial.toLowerCase())))) {
      throw badRequest(`Laptops row ${rowNumber}: duplicate Code and SN identity. Each Code and each SN must be unique.`);
    }
    identities.add(unitKey);
    codes.add(code.toLowerCase());
    if (serial) serials.add(serial.toLowerCase());
    const { specs, fullSpecs } = laptopSpecifications(detail, warranty);
    if (modelNumber) Object.assign(fullSpecs, { modelNumber });
    if (condition) Object.assign(fullSpecs, { condition });
    if (isSheetUnitUpcoming(stockStatus, quantity)) Object.assign(fullSpecs, { comingSoon: true });
    const deliveryStatus = cleanText(cells[headers.indexOf("status")]);
    if (deliveryStatus) Object.assign(fullSpecs, { deliveryStockLocations: [{ status: deliveryStatus, quantity: stockQuantity }] });
    Object.assign(fullSpecs, { promotion: readSheetPromotion(headers, cells, price), gallery: sheetGallery(headers, cells), photoSource: cleanText(cells[headers.indexOf("photo_source_url")]) });

    rows.push({
      spec: detail,
      arrival,
      product: productRow({
        rowNumber,
        sourceKey,
        sourceSheet: sheet,
        name,
        sheetWholesale: unitInventory ? readLaptopWholesale(headers, cells, price) : readSheetWholesale(headers, cells, price),
        sheetB2bPrice: readSheetB2bPrice(headers, cells),
        type: "laptop",
        category: "Laptop",
        brand,
        price,
        stockQuantity,
        specs,
        fullSpecs,
      }),
    });
    if (unitInventory) Object.assign(rows[rows.length - 1].product, {
      unitInventory: true,
      sheetUnits: serial ? [{ key: unitKey, code, serialNumber: serial, row: rowNumber, quantity: stockQuantity }] : [],
      rowQuantities: [{ row: rowNumber, quantity: stockQuantity }],
    });
  });

  return { rows, quantityColumnIndex: quantityIndex, stockStatusColumn };
}

/**
 * Keep the existing model key for its primary grade. Split only models whose
 * rows describe distinct conditions or an independently priced clearance arrival.
 */
function splitLaptopConditionPools(rows: SheetSourceRow[]) {
  const models = new Map<string, SheetSourceRow[]>();
  for (const row of rows) {
    const key = row.product.sourceKey;
    const model = models.get(key) ?? [];
    model.push(row);
    models.set(key, model);
  }

  const gradeOrder = Object.keys(PRODUCT_GRADES);
  const offerRank = ([grade, upcoming]: readonly [string, boolean]) => {
    const rank = gradeOrder.indexOf(grade);
    return (rank < 0 ? gradeOrder.length : rank) * 2 + Number(upcoming);
  };

  for (const [baseKey, model] of models) {
    if (model.length < 2) continue;
    const offers = model.map((row) => {
      const { condition } = row.product.fullSpecs;
      const grade = classifyLaptopCondition(condition);
      const clearance = grade === "new-clearance" || grade === "clearance-b";
      return {
        row,
        identity: [grade ?? normalizeLaptopCondition(condition ?? ""), clearance && row.arrival === true] as const,
      };
    });
    const identities = offers.map(({ identity }) => identity).filter(([grade]) => grade);
    if (identities.length === 0) continue;

    const primary = identities.reduce((selected, identity) =>
      offerRank(identity) < offerRank(selected) || (offerRank(identity) === offerRank(selected) && identity[0] < selected[0])
        ? identity : selected,
    );
    for (const { row, identity } of offers) {
      // Blank grades on historical rows retain their original association.
      if (!identity[0] && row.product.stock !== "In Stock" && !row.arrival) continue;
      if (identity[0] === primary[0] && identity[1] === primary[1]) continue;
      const gradeKey = createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 12);
      row.product.sourceKey = `${baseKey}:condition-${gradeKey}`;
    }
  }
}

function parseInventorySheet(
  values: unknown[][],
  sheet: "Accessories" | "PC Parts"
) {
  const requiredHeaders =
    sheet === "Accessories"
      ? ["pur_no", "category", "brand", "model"]
      : ["pur_no", "category", "brand", "description"];
  const { headers, index: headerIndex } = findHeaderRow(
    values,
    sheet,
    requiredHeaders
  );
  const categoryIndex = requireColumn(headers, sheet, "category");
  const retailMmkIndex = requireColumn(headers, sheet, "retail_price_mmk");
  const brandIndex = requireColumn(headers, sheet, "brand");
  const nameIndex = requireColumn(
    headers,
    sheet,
    sheet === "Accessories" ? "model" : "description"
  );
  const modelNumberIndex =
    headers.includes("model_no") ? headers.indexOf("model_no") : undefined;
  const specsIndex =
    sheet === "Accessories" ? requireColumn(headers, sheet, "specs") : headers.includes("specifications") ? headers.indexOf("specifications") : undefined;
  const warrantyIndex =
    sheet === "Accessories" ? requireColumn(headers, sheet, "warranty") : undefined;
  const unitInventory = headers.includes("sn") && headers.includes("qty");
  const stockStatusColumn = unitInventory ? readStockStatusColumn(headers, sheet) : undefined;
  const warehouseColumn = headers.includes("in_stock_status") && headers.includes("status")
    ? headers.indexOf("status") : headers.indexOf("stock_status");
  const codes = new Set<string>();
  const closingQuantityIndex = unitInventory ? requireColumn(headers, sheet, "qty") : requireInventoryColumn({
    values,
    headerIndex,
    headers,
    sheet,
    directAliases: ["closingqty", "closing_qty", "qty"],
    groupPrefixes: ["closing_inv", "closing_inventory"],
    subheaderAliases: ["qty", "quantity"],
    label: "Closing Qty",
  });
  const rows: SheetSourceRow[] = [];

  // The live workbook uses a dated group header followed by Qty/Pur Cost/Amt
  // subheaders. The legacy flattened layout remains supported. Header and
  // spacer rows are ignored because they do not contain a product name.
  values.slice(headerIndex + 1).forEach((cells, offset) => {
    const rowNumber = headerIndex + offset + 2;
    const name = cleanText(cells[nameIndex]);

    if (!name) return;

    const price = parsePrice(cells[retailMmkIndex]) ?? 0;

    const brand = cleanText(cells[brandIndex]) || "Unknown";
    const category = cleanText(cells[categoryIndex]) || sheet;
    const modelLabel =
      modelNumberIndex === undefined ? "" : cleanText(cells[modelNumberIndex]);
    const modelNumber = /^(?:n\/?a|unknown|none|[-–—]+)$/i.test(modelLabel) ? "" : modelLabel;
    const detail =
      specsIndex === undefined
        ? name
        : cleanText(cells[specsIndex]) || name;
    const warranty =
      warrantyIndex === undefined ? "" : cleanText(cells[warrantyIndex]);
    const quantity = unitInventory ? parseUnitAvailability(cells[closingQuantityIndex], rowNumber, sheet) : parseQuantity(cells[closingQuantityIndex]);
    const stockStatus = stockStatusColumn === undefined ? "" : cleanText(cells[stockStatusColumn]);
    const stockQuantity = unitInventory ? Number(isSheetUnitAvailable(stockStatus, quantity)) : quantity;
    const code = cleanText(cells[headers.indexOf("code") >= 0 ? headers.indexOf("code") : headers.indexOf("pur_no")]);
    const serialNumber = cleanText(cells[headers.indexOf("sn")]);
    if (unitInventory && (!code || codes.has(code.toLowerCase()))) throw badRequest(`${sheet} row ${rowNumber}: each item needs a unique Code/Pur no.`);
    codes.add(code.toLowerCase());
    const condition = /used/i.test(cleanText(cells[headers.indexOf("remark")])) ? "Used" : "";
    const prefix = `production:${sheet.toLowerCase().replace(/\s+/g, "-")}:`;
    const unitKey = createSourceKey(sheet, [code]).replace(prefix, `${prefix}unit:`);
    const { specs, fullSpecs } = detailSpecifications(detail, warranty);
    if (modelNumber) Object.assign(fullSpecs, { modelNumber });
    if (unitInventory) Object.assign(fullSpecs, {
      condition,
      ...(isSheetUnitUpcoming(stockStatus, quantity) ? { comingSoon: true } : {}),
      deliveryStockLocations: [{ status: cleanText(cells[warehouseColumn]), quantity: stockQuantity }],
    });
    Object.assign(fullSpecs, { promotion: readSheetPromotion(headers, cells, price), gallery: sheetGallery(headers, cells), photoSource: cleanText(cells[headers.indexOf("photo_source_url")]) });

    const poolIdentity = modelNumber
      ? [brand, category, modelNumber, name, warranty, condition]
      : [brand, category, name, name, warranty, condition, specFingerprint(detail)];
    const sourceKey = unitInventory
      ? createSourceKey(sheet, poolIdentity).replace(prefix, modelNumber ? `${prefix}pool:model:` : `${prefix}pool:`)
      : createSourceKey(sheet, [brand, category, modelNumber || name]);

    rows.push({
      spec: specsIndex === undefined ? "" : cleanText(cells[specsIndex]),
      product: productRow({
        rowNumber,
        sourceKey,
        sourceSheet: sheet,
        name,
        sheetWholesale: unitInventory ? (() => {
          const wholesale = parsePrice(cells[headers.indexOf("wholesale_price")]);
          const rounded = wholesale == null ? 0 : Math.round(wholesale);
          return rounded > 0 && rounded <= price && rounded <= 2147483647 ? { unitPrice: rounded, minQuantity: 1 } : null;
        })() : readSheetWholesale(headers, cells, price),
        sheetB2bPrice: readSheetB2bPrice(headers, cells),
        type: "accessory",
        category,
        brand,
        price,
        stockQuantity,
        specs,
        fullSpecs,
      }),
    });
    if (unitInventory) Object.assign(rows[rows.length - 1].product, {
      unitInventory: true, sheetUnits: [{ key: unitKey, code, serialNumber, row: rowNumber, quantity: stockQuantity }],
    });
  });

  return { rows, quantityColumnIndex: closingQuantityIndex, stockStatusColumn };
}

/** One workbook row, with the raw specs text used to tell versions apart. */
type SheetSourceRow = { product: ProductSheetRow; spec: string; arrival?: boolean };

export type SpecVariantGroup = {
  sheet: ProductionSheetName;
  name: string;
  versions: { label: string; quantity: number; rows: number[] }[];
};

const VARIANT_KEY_SEPARATOR = ":v-";

/** "16 GB RAM" and "16gb ram" are the same spec; spacing, case and bullets are ignored. */
function specFingerprint(spec: string) {
  return spec.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function specParts(spec: string) {
  return spec
    .split(/[•/|;,\n]/)
    .map((part) => cleanText(part))
    .filter(Boolean);
}

/**
 * The key of the product a spec version was split from, or null when the key
 * is not a version. A new version copies that product's photos.
 */
export function specVariantBaseKey(sourceKey: string) {
  const index = sourceKey.indexOf(VARIANT_KEY_SEPARATOR);
  return index === -1 ? null : sourceKey.slice(0, index);
}

/**
 * Rows of the same model whose specs differ (e.g. 256 GB vs 512 GB SSD) become
 * separate products, so each version has its own stock and a sale of one never
 * deducts the other.
 *
 * - The version in the model's first row keeps the model's existing key, so
 *   the product already on the website (photos, wishlists, orders) stays
 *   attached to it. Other versions get a key derived from their specs.
 * - A row with blank specs is not a version of its own; it joins that first
 *   version, as it always did.
 * - Models whose rows all share one spec are untouched.
 */
function splitSpecVariants(sourceRows: SheetSourceRow[]) {
  const byModel = new Map<string, SheetSourceRow[]>();
  for (const row of sourceRows) {
    if (isModelPool(row.product.sourceKey)) continue;
    const list = byModel.get(row.product.sourceKey) ?? [];
    list.push(row);
    byModel.set(row.product.sourceKey, list);
  }

  const groups: SpecVariantGroup[] = [];

  for (const [baseKey, modelRows] of byModel) {
    const versions = new Map<string, SheetSourceRow[]>();
    for (const row of modelRows) {
      const fingerprint = specFingerprint(row.spec);
      if (!fingerprint) continue;
      versions.set(fingerprint, [...(versions.get(fingerprint) ?? []), row]);
    }
    if (versions.size < 2) continue;

    const blankRows = modelRows.filter((row) => !specFingerprint(row.spec));
    const entries = [...versions.entries()];
    entries[0][1].push(...blankRows);

    const partSets = entries.map(([, rows]) =>
      specParts(rows[0].spec).map((part) => ({ part, key: specFingerprint(part) }))
    );
    const model = modelRows[0].product;
    const group: SpecVariantGroup = { sheet: model.sourceSheet, name: model.name, versions: [] };
    // Shared by every version so the website can show them on one page. It is
    // public, so it is derived from -- never equal to -- the server-only key.
    const variantGroup = createHash("sha256")
      .update(`variant-group:${baseKey}`)
      .digest("hex")
      .slice(0, 16);

    entries.forEach(([fingerprint, rows], index) => {
      // Name each version by the parts the other versions do not share.
      const unique = partSets[index]
        .filter(({ key }) => !partSets.every((parts) => parts.some((other) => other.key === key)))
        .map(({ part }) => part)
        .join(" · ");
      const label = truncateLabel(unique || rows[0].spec);
      const sourceKey =
        index === 0
          ? baseKey
          : `${baseKey}${VARIANT_KEY_SEPARATOR}${createHash("sha256").update(fingerprint).digest("hex").slice(0, 12)}`;

      for (const row of rows) {
        row.product.sourceKey = sourceKey;
        row.product.name = `${row.product.name} (${label})`;
        row.product.fullSpecs = {
          ...row.product.fullSpecs,
          variant: { group: variantGroup, model: group.name, label },
        };
      }
      group.versions.push({
        label,
        quantity: rows.reduce((sum, row) => sum + (row.product.stockQuantity ?? 0), 0),
        rows: rows.map((row) => row.product.rowNumber).sort((a, b) => a - b),
      });
    });

    groups.push(group);
  }

  return groups;
}

function truncateLabel(label: string) {
  return label.length > 60 ? `${label.slice(0, 57).trim()}…` : label;
}

function mergeProductRows(rows: ProductSheetRow[]) {
  const products = new Map<string, ProductSheetRow>();

  for (const row of rows) {
    const current = products.get(row.sourceKey);

    if (!current) {
      products.set(row.sourceKey, { ...row });
      continue;
    }

    const deliveryStockLocations = [...(current.fullSpecs.deliveryStockLocations ?? []), ...(row.fullSpecs.deliveryStockLocations ?? [])];
    const unitPool = row.unitInventory;
    const hadStock = (current.stockQuantity ?? 0) > 0;
    const hasStock = (row.stockQuantity ?? 0) > 0;
    const comingSoon = current.fullSpecs.comingSoon || row.fullSpecs.comingSoon;
    const currentPriority = hadStock ? 2 : current.fullSpecs.comingSoon ? 1 : 0;
    const rowPriority = hasStock ? 2 : row.fullSpecs.comingSoon ? 1 : 0;
    const preferAvailableRow = unitPool && currentPriority !== rowPriority;
    const useRowDetails = preferAvailableRow
      ? rowPriority > currentPriority
      : (row.specs.detail?.length ?? 0) > (current.specs.detail?.length ?? 0);
    current.sourceRows.push(...row.sourceRows);
    current.rowQuantities.push(...row.rowQuantities);
    if (row.sheetUnits) current.sheetUnits = [...(current.sheetUnits ?? []), ...row.sheetUnits];
    current.stockQuantity =
      (current.stockQuantity ?? 0) + (row.stockQuantity ?? 0);
    current.stock = current.stockQuantity > 0 ? "In Stock" : "Out of Stock";
    const promotion = preferAvailableRow
      ? (useRowDetails ? row.fullSpecs.promotion : current.fullSpecs.promotion)
      : current.price === row.price && JSON.stringify(current.fullSpecs.promotion) === JSON.stringify(row.fullSpecs.promotion)
      ? current.fullSpecs.promotion : null;
    current.price = preferAvailableRow
      ? (useRowDetails ? row.price : current.price)
      : Math.max(current.price, row.price);
    // Conflicting duplicate-row terms are not silently combined into a deal.
    if (preferAvailableRow) {
      if (useRowDetails) {
        current.sheetWholesale = row.sheetWholesale;
        current.sheetB2bPrice = row.sheetB2bPrice;
      }
    } else {
      if (JSON.stringify(current.sheetWholesale) !== JSON.stringify(row.sheetWholesale)) current.sheetWholesale = null;
      if (current.sheetB2bPrice !== row.sheetB2bPrice) current.sheetB2bPrice = null;
    }

    if (useRowDetails) {
      current.specs = row.specs;
      current.fullSpecs = row.fullSpecs;
    }
    current.fullSpecs = { ...current.fullSpecs, promotion, ...(comingSoon ? { comingSoon } : {}), ...(deliveryStockLocations.length ? { deliveryStockLocations } : {}) };
  }

  return [...products.values()].sort((left, right) =>
    left.sourceKey.localeCompare(right.sourceKey)
  );
}

export function parseProductionSheets(values: ProductionSheetsValues, options: { quarantineInvalidLaptopRows?: boolean } = {}) {
  const inventory = options.quarantineInvalidLaptopRows
    ? quarantineLaptopRows(values.Laptops) : { values: values.Laptops, skippedRows: [] };
  const skippedRows: ProductionSkippedRow[] = inventory.skippedRows.map(row => ({ sheet: "Laptops", ...row }));
  const laptops = parseLaptops(inventory.values);
  splitLaptopConditionPools(laptops.rows);
  const accessories = parseInventorySheet(
    values.Accessories,
    "Accessories"
  );
  const pcParts = parseInventorySheet(values["PC Parts"], "PC Parts");
  const sourceRows = [...laptops.rows, ...accessories.rows, ...pcParts.rows];
  const specVariants = splitSpecVariants(sourceRows);
  const sourceProducts = sourceRows.map((row) => row.product);
  const quantityColumns = {
    Laptops: laptops.quantityColumnIndex,
    Accessories: accessories.quantityColumnIndex,
    "PC Parts": pcParts.quantityColumnIndex,
  };
  const stockStatusColumns = {
    Laptops: laptops.stockStatusColumn,
    Accessories: accessories.stockStatusColumn,
    "PC Parts": pcParts.stockStatusColumn,
  };
  const products = mergeProductRows(sourceProducts);
  const unknownBrandCount = products.filter(
    (product) => product.brand === "Unknown"
  ).length;
  const distinctPrices = new Set(products.map((product) => product.price));
  const pendingPrices = products.filter((product) => product.price <= 0).length;
  const warnings = [
    ...(pendingPrices ? [`${pendingPrices} products have no positive Retail Price MMK. They will show Price pending and cannot be purchased until priced.`] : []),
    "Products without image data use the production placeholder; later manual image edits are preserved by sync.",
    ...(unknownBrandCount
      ? [`${unknownBrandCount} products have no production brand and use \"Unknown\".`]
      : []),
    ...specVariants.map(
      (group) =>
        `${group.name} (${group.sheet}) has ${group.versions.length} versions with different specs, shown on one page with version buttons and separate stock: ${group.versions
          .map((version) => `${version.label} = ${version.quantity} in stock (rows ${version.rows.join(", ")})`)
          .join("; ")}. If they are the same laptop, make the specs text match in the sheet.`
    ),
    ...(products.length > 10 && distinctPrices.size === 1
      ? [
          `All ${products.length} imported products currently use the same workbook price (${products[0]?.price.toLocaleString()}). Confirm that this is intentional before syncing.`,
        ]
      : []),
  ];

  return {
    products,
    skippedRows,
    warnings,
    specVariants,
    quantityColumns,
    stockStatusColumns,
    tabs: values.tabs,
    summary: {
      sourceRows: sourceProducts.length,
      products: products.length,
      skippedRows: skippedRows.length,
      bySheet: productionSheets.map((sheet) => ({
        sheet,
        products: products.filter((product) => product.sourceSheet === sheet)
          .length,
        priced: products.filter(product => product.sourceSheet === sheet && product.price > 0).length,
        pendingPrices: products.filter(product => product.sourceSheet === sheet && product.price <= 0).length,
      })),
    },
  };
}

function sheetNameFromRange(range: string | undefined) {
  return cleanText(range?.split("!")[0]).replace(/^'|'$/g, "");
}

/** Match workbook tab titles to stable storefront categories. */
async function fetchProductionValues(onlySheet?: ProductionSheetName, token?: string) {
  const { spreadsheetId } = getGoogleSheetsConfig();
  const accessToken = token ?? await getAccessToken();
  const requestOptions = {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store" as const,
  };
  const meta = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title,gridProperties(columnCount))`,
    { ...requestOptions, signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS) }
  );
  if (!meta.ok) throw badRequest("Unable to identify the inventory tabs in the Google Sheet.");
  const { sheets } = await meta.json() as { sheets?: { properties: SheetTab & { gridProperties?: { columnCount?: number } } }[] };
  const byTitle = new Map(sheets?.map(({ properties }) => [properties.title, properties]));
  const requested = onlySheet ? [onlySheet] : productionSheets;
  const tabs: NonNullable<ProductionSheetsValues["tabs"]> = {};
  const url = new URL(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet`
  );

  for (const tab of requested) {
    const properties = workbookTitles[tab].map(title => byTitle.get(title)).find(Boolean);
    if (!properties) throw badRequest(`The workbook is missing the "${workbookTitles[tab][0]}" tab.`);
    const { title, sheetId } = properties;
    tabs[tab] = { title, sheetId };
    const lastColumn = Math.min(78, properties.gridProperties?.columnCount ?? 78) - 1;
    url.searchParams.append("ranges", `'${title}'!A:${columnLetter(lastColumn)}`);
  }
  url.searchParams.set("majorDimension", "ROWS");
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");

  const response = await fetch(url, {
    ...requestOptions,
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });

  if (!response.ok) {
    console.error("[google-sheets] production sheet fetch failed", {
      status: response.status,
    });
    throw badRequest(
      "Unable to read the production Google Sheet. Check the spreadsheet ID, tab names, and sharing settings."
    );
  }

  const data = (await response.json()) as SheetsBatchGetResponse;
  const valuesBySheet = new Map(
    (data.valueRanges ?? []).map((valueRange) => [
      sheetNameFromRange(valueRange.range),
      valueRange.values ?? [],
    ])
  );
  const values: ProductionSheetsValues = {
    Laptops: [["Pur no","Brand","Model No","Model","Specs Detail","Warranty","Qty","Retail Price MMK"]],
    Accessories: [["Pur no","Category","Brand","Model No","Model","Specs","Warranty","ClosingQty","Retail Price MMK"]],
    "PC Parts": [["Pur no","Category","Brand","Description","ClosingQty","Retail Price MMK"]],
    tabs,
  };

  for (const tab of requested) {
    const title = tabs[tab]!.title;
    const sheetValues = valuesBySheet.get(title);
    if (!sheetValues) {
      throw badRequest(`The production workbook did not return the "${title}" tab.`);
    }
    values[tab] = sheetValues;
  }

  return values;
}

const imageSheetTitles = {
  Laptops: "Laptops",
  Accessories: "Accessories",
  "PC Parts": "PC Components",
} as const satisfies Record<ProductionSheetName, string>;

const IMAGE_SHEET_PHOTO_COLUMNS = [
  ["front", "Front view"],
  ["back", "Rear view"],
  ["left_side", "Left side"],
  ["right_side", "Right side"],
  ["open_top", "Open / top view"],
  ["detail", "Detail view"],
] as const;

function modelNumberKey(value: unknown) {
  return cleanText(value).toUpperCase();
}

function imageProductNameKey(name: unknown, brand: unknown) {
  const normalize = (value: unknown) =>
    cleanText(value).normalize("NFKC").replace(/\s+/g, " ").trim().toUpperCase();
  const product = normalize(name);
  return product ? "product:" + JSON.stringify([normalize(brand) || "UNKNOWN", product]) : "";
}

function imageProductKey(product: ProductSheetRow) {
  const model = modelNumberKey(product.fullSpecs.modelNumber);
  return model || (product.sourceSheet === "Laptops" ? "" : imageProductNameKey(product.name, product.brand));
}

type ImageSheetEntry = ProductPhoto & { drive: ReturnType<typeof parseDrivePhotoLink> };

function parseImageSheet(values: unknown[][], title: string, allowProductName: boolean) {
  const headings = (values[0] ?? []).map(normalizeHeader);
  const modelColumn = headings.findIndex(header => header === "model_no" || header === "model_number");
  const productNameColumn = allowProductName ? headings.indexOf("product_name") : -1;
  const brandColumn = headings.indexOf("brand");
  const photoColumns = headings.flatMap((header, index) => {
    const angle = IMAGE_SHEET_PHOTO_COLUMNS.find(([key]) => key === header);
    const numbered = header.match(/^photo_link_(\d+)$/);
    return angle || numbered ? [{ index, label: angle?.[1] ?? `Photo ${numbered![1]}` }] : [];
  });
  if (modelColumn < 0 || !photoColumns.length) {
    throw badRequest(`Image Sheet ${title}: expected a Model No column and at least one photo column.`);
  }

  const galleries = new Map<string, ImageSheetEntry[] | null>();
  for (const row of values.slice(1)) {
    const model = modelNumberKey(row[modelColumn]) ||
      (productNameColumn >= 0 ? imageProductNameKey(row[productNameColumn], row[brandColumn]) : "");
    if (!model) continue;
    if (galleries.has(model)) {
      galleries.set(model, null);
      continue;
    }
    const entries = photoColumns.flatMap(({ index, label }) => {
      const url = typeof row[index] === "string" ? row[index].trim() : "";
      return url ? [{ url, label, drive: parseDrivePhotoLink(url) }] : [];
    });
    galleries.set(model, entries);
  }
  return galleries;
}

async function fetchImageSheet(spreadsheetId: string, title: string, accessToken: string, allowProductName: boolean) {
  const range = encodeURIComponent(`'${title}'!A:Z`);
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw badRequest(`Image Sheet: unable to read the ${title} tab (HTTP ${response.status}).`);
  const data: SheetsValueRange = await response.json();
  return parseImageSheet(data.values ?? [], title, allowProductName);
}

export async function fetchProductsSheet(onlySheet?: ProductionSheetName, { includeImages = false, dryRun = false } = {}) {
  const imageId = includeImages ? process.env.GOOGLE_SHEETS_IMAGE_SPREADSHEET_ID?.trim() : undefined;
  if (!imageId) return parseProductionSheets(await fetchProductionValues(onlySheet), { quarantineInvalidLaptopRows: true });

  const token = await getAccessToken();
  const requestedSheets = onlySheet ? [onlySheet] : productionSheets;
  const [values, imageSheets] = await Promise.all([
    fetchProductionValues(onlySheet, token),
    Promise.all(requestedSheets.map(async sheet => {
      const title = imageSheetTitles[sheet];
      return { sheet, title, images: await fetchImageSheet(imageId, title, token, sheet !== "Laptops").catch(() => null) };
    })),
  ]);
  const snapshot = parseProductionSheets(values, { quarantineInvalidLaptopRows: true });
  const photoSheets = imageSheets.flatMap(({ sheet, title, images }) => {
    if (!images) {
      snapshot.warnings.push(`Image Sheet ${title} could not be read. Existing linked photos were kept. Check the tab headers and service account access.`);
      return [];
    }

    const products = snapshot.products.filter(product => product.sourceSheet === sheet);
    const inventoryModels = new Set(products.map(imageProductKey).filter(Boolean));
    const visibleProducts = products.filter(product => isStorefrontProductAvailable(product));
    const visibleModels = new Set(visibleProducts.map(imageProductKey).filter(Boolean));
    const duplicates = [...images.values()].filter(gallery => gallery === null).length;
    if (duplicates) snapshot.warnings.push(`Image Sheet ${title} has duplicate rows for ${duplicates} model(s). Existing linked photos were kept for those models.`);
    const unmatched = [...images].filter(([model, entries]) => entries?.length && !inventoryModels.has(model)).length;
    if (unmatched) snapshot.warnings.push(`Image Sheet ${title} has photo links for ${unmatched} model(s) with no matching inventory product.`);
    return [{ title, images, visibleProducts, visibleModels }];
  });

  const driveLinks = photoSheets.flatMap(({ images, visibleModels }) =>
    [...visibleModels].flatMap(model =>
      (images.get(model) ?? []).flatMap(entry => entry.drive ? [entry.drive] : [])
    )
  );
  const drivePhotos = await loadLaptopDrivePhotos(driveLinks, getGoogleDriveReadToken, dryRun);

  for (const { title, images, visibleProducts, visibleModels } of photoSheets) {
    const resolved = new Map<string, ProductPhoto[]>();
    for (const model of visibleModels) {
      const entries = images.get(model);
      if (entries === null) continue;
      const gallery: ProductPhoto[] = [];
      let failed = false;
      for (const { label, url, drive } of entries ?? []) {
        if (drive) {
          const result = drivePhotos.get(drivePhotoKey(drive));
          if (result?.error) {
            snapshot.warnings.push(`Image Sheet ${title}, ${model}, ${label}: ${result.error} Existing linked photos were kept.`);
            failed = true;
          } else if (result?.url) {
            gallery.push({ url: result.url, label });
          }
        } else if (/^https:\/\//i.test(url) && !/^https:\/\/drive\.google\.com(?:[/:?#]|$)/i.test(url) && normalizeGallery([{ url, label }]).length) {
          gallery.push({ url, label });
        } else if (/^https:\/\/drive\.google\.com(?:[/:?#]|$)/i.test(url)) {
          snapshot.warnings.push(`Image Sheet ${title}, ${model}, ${label}: use a Google Drive file link. Existing linked photos were kept.`);
          failed = true;
        }
      }
      if (!failed && (!dryRun || !entries?.some(entry => entry.drive))) resolved.set(model, normalizeGallery(gallery));
    }
    for (const product of visibleProducts) {
      const gallery = resolved.get(imageProductKey(product));
      if (gallery) product.fullSpecs.imageSheetGallery = gallery;
    }
  }
  return snapshot;
}

// ---------------------------------------------------------------------------
// Adding and deleting products from the admin panel
// ---------------------------------------------------------------------------

/** What the admin "Add Product" form supplies for a new workbook row. */
export type SheetProductInput = {
  sheet: ProductionSheetName;
  name: string;
  brand: string;
  category: string;
  price: number;
  stockQuantity: number;
  specs?: Product["specs"];
  fullSpecs?: Product["fullSpecs"];
};

const PRODUCTION_SHEET_NAMES: readonly string[] = productionSheets;

export function isProductionSheetName(value: unknown): value is ProductionSheetName {
  return typeof value === "string" && PRODUCTION_SHEET_NAMES.includes(value);
}

// Website-only keys of full_specs; they are not product specifications.
const NON_SPEC_KEYS = new Set([
  "code",
  "serialNumber",
  "gallery",
  "galleryManagedBy",
  "imageSheetGallery",
  "modelNumber",
  "photoSource",
  "promotion",
  "variant",
  "archived",
  "warranty",
  "detail",
]);

// The laptop parser picks these fields out of the specs text by keyword, so a
// bare value such as "8GB" is given the word that identifies it.
const SPEC_KEYWORDS: Record<string, { pattern: RegExp; suffix: string }> = {
  ram: { pattern: /\b(ram|memory|(?:lp)?ddr\d*[a-z]*)\b/i, suffix: "RAM" },
  storage: { pattern: /\b(ssd|hdd|nvme|storage)\b/i, suffix: "storage" },
  display: { pattern: /\b(display|screen|inch|fhd|qhd|uhd|oled)\b/i, suffix: "display" },
  graphics: { pattern: /\b(graphics|gpu|geforce|radeon|iris)\b/i, suffix: "graphics" },
};

/** Turns the form's specs into the workbook's "• part • part" specs text. */
export function specsToSheetDetail(
  specs: Product["specs"] = {},
  fullSpecs: Product["fullSpecs"] = {}
) {
  const existing = cleanText((fullSpecs as Record<string, unknown>).detail ?? (specs as Record<string, unknown>).detail);
  if (existing) return existing;

  const parts: string[] = [];
  const seen = new Set<string>();
  const entries = [
    ...Object.entries(fullSpecs as Record<string, unknown>),
    ...Object.entries(specs as Record<string, unknown>),
  ];

  for (const [key, raw] of entries) {
    if (NON_SPEC_KEYS.has(key)) continue;
    if (typeof raw !== "string" && typeof raw !== "number") continue;
    const value = cleanText(raw).replace(/•/g, "-");
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());

    const keyword = SPEC_KEYWORDS[key];
    if (keyword) {
      parts.push(keyword.pattern.test(value) ? value : `${value} ${keyword.suffix}`);
    } else if (key === "cpu" || key === "processor") {
      parts.push(value);
    } else {
      const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
      parts.push(`${label.charAt(0).toUpperCase()}${label.slice(1)}: ${value}`);
    }
  }

  return parts.length ? `• ${parts.join(" • ")}` : "";
}

/**
 * The workbook row for a product added from the admin panel, and where it
 * goes: directly under the tab's last used row. Cells left null are not
 * written. Pure, so it can be tested without Google.
 */
export function buildSheetProductRow(values: unknown[][], input: SheetProductInput) {
  const sheet = input.sheet;
  const { headers, index: headerIndex } = findHeaderRow(
    values,
    sheet,
    sheet === "Laptops"
      ? ["pur_no", "brand", "model", "qty"]
      : sheet === "Accessories"
        ? ["pur_no", "category", "brand", "model"]
        : ["pur_no", "category", "brand", "description"]
  );
  const cells: (string | number | null)[] = [];
  const set = (column: number, value: string | number | null) => {
    if (column < 0 || value === null || value === "") return;
    while (cells.length <= column) cells.push(null);
    cells[column] = value;
  };
  const quantity = Math.max(0, Math.floor(input.stockQuantity));
  const unitInventory = (sheet === "Laptops" && headers.includes("code") && headers.includes("sn")) || (sheet !== "Laptops" && headers.includes("sn") && headers.includes("qty"));
  if (unitInventory) {
    parseUnitAvailability(input.stockQuantity, values.length + 1, sheet);
    set(readStockStatusColumn(headers, sheet), quantity === 1 ? "Y" : "N");
    const code = cleanText(input.fullSpecs?.code);
    const serial = cleanText(input.fullSpecs?.serialNumber);
    if (!code || (sheet === "Laptops" && !serial)) throw badRequest("Add Code and serialNumber specifications for this individual laptop, or add its row in the Laptops sheet.");
    set(headers.indexOf("code") >= 0 ? headers.indexOf("code") : headers.indexOf("pur_no"), code);
    set(headers.indexOf("sn"), serial);
  }
  const price = input.price > 0 ? Math.round(input.price) : null;
  const warranty = cleanText((input.fullSpecs as Record<string, unknown> | undefined)?.warranty);
  const detail = specsToSheetDetail(input.specs, input.fullSpecs);

  if (!unitInventory) set(headers.indexOf("pur_no"), `WEB-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`);
  set(requireColumn(headers, sheet, "brand"), cleanText(input.brand));
  set(requireColumn(headers, sheet, "retail_price_mmk"), price);
  set(headers.indexOf("model_no"), cleanText(input.fullSpecs?.modelNumber));

  if (sheet === "Laptops") {
    set(headers.indexOf("grade"), cleanText(input.fullSpecs?.condition));
    set(requireColumn(headers, sheet, "model"), cleanText(input.name));
    set(requireColumn(headers, sheet, "specs_detail"), detail);
    set(requireColumn(headers, sheet, "warranty"), warranty);
    set(requireColumn(headers, sheet, "qty"), quantity);
  } else {
    set(requireColumn(headers, sheet, "category"), cleanText(input.category));
    set(headers.indexOf("remark"), "Added from the website admin panel");
    if (sheet === "Accessories") {
      set(requireColumn(headers, sheet, "model"), cleanText(input.name));
      set(requireColumn(headers, sheet, "specs"), detail);
      set(requireColumn(headers, sheet, "warranty"), warranty);
    } else {
      set(requireColumn(headers, sheet, "description"), cleanText(input.name));
      set(headers.indexOf("specifications"), detail);
    }
    set(
      unitInventory ? requireColumn(headers, sheet, "qty") : requireInventoryColumn({
        values,
        headerIndex,
        headers,
        sheet,
        directAliases: ["closingqty", "closing_qty", "qty"],
        groupPrefixes: ["closing_inv", "closing_inventory"],
        subheaderAliases: ["qty", "quantity"],
        label: "Closing Qty",
      }),
      quantity
    );
  }

  return { rowNumber: values.length + 1, cells };
}

/**
 * Adds a product to its workbook tab as a new row, so the sheet stays the one
 * list of products. Refuses a product the sheet already has: that row would
 * silently merge into the existing product instead of creating a new one.
 * The caller holds the sheet stock lock and runs the sync afterwards.
 */
export async function appendSheetProduct(input: SheetProductInput) {
  const { spreadsheetId } = getGoogleSheetsConfig();
  const values = await fetchProductionValues();
  const { rowNumber, cells } = buildSheetProductRow(values[input.sheet], input);

  const preview = parseProductionSheets({
    ...values,
    [input.sheet]: [...values[input.sheet], cells],
  }, { quarantineInvalidLaptopRows: true });
  const added = preview.products.find(
    (product) => product.sourceSheet === input.sheet && product.rowQuantities.some(row => !row.tab && row.row === rowNumber)
  );
  if (!added) {
    throw badRequest("This product could not be placed in the Google Sheet. Check its name.");
  }
  if (added.sourceRows.length > 1 && !added.unitInventory) {
    const others = added.sourceRows.filter((row) => row !== rowNumber).join(", ");
    throw conflict(
      `The "${input.sheet}" tab already has this product (row ${others}). Change its stock there or edit the existing product instead of adding it again.`
    );
  }

  const accessToken = await getAccessToken();
  const range = `'${values.tabs?.[input.sheet]?.title ?? input.sheet}'!A${rowNumber}`;
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      // RAW: text typed in the form is never run as a spreadsheet formula.
      body: JSON.stringify({ range, majorDimension: "ROWS", values: [cells] }),
      cache: "no-store",
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    console.error("[google-sheets] product row write failed", { status: response.status });
    throw badRequest(
      "The product could not be written to the Google Sheet, so nothing was saved. Check that the sheet is shared with the service account as an editor."
    );
  }

  return { sheet: input.sheet, row: rowNumber };
}

export type SheetRowDeletion =
  | { status: "not_in_sheet" }
  | { status: "deleted"; sheet: ProductionSheetName; rows: number[] };

/**
 * Deletes a product's rows from the workbook, so a product deleted in the
 * admin panel does not come back on the next sync. The caller holds the sheet
 * stock lock.
 */
export async function deleteSheetProductRows(sourceKey: string): Promise<SheetRowDeletion> {
  const { spreadsheetId } = getGoogleSheetsConfig();
  const { products, tabs } = await fetchProductsSheet();
  const product = products.find((item) => item.sourceKey === sourceKey);
  if (!product) return { status: "not_in_sheet" };

  const accessToken = await getAccessToken();
  const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };
  // Bottom row first, so deleting one row never moves the next one.
  const rows = [...product.rowQuantities].sort((a, b) => b.row - a.row);
  const sheetId = tabs?.[product.sourceSheet]?.sheetId;
  if (sheetId === undefined) throw badRequest("Unable to identify the product's inventory tab.");
  const requests = rows.map(({ row }) => ({
    deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: row - 1, endIndex: row } },
  }));
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ requests }),
      cache: "no-store",
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    console.error("[google-sheets] product row delete failed", { status: response.status });
    throw badRequest("The product's rows could not be deleted from the Google Sheet.");
  }

  return { status: "deleted", sheet: product.sourceSheet, rows: rows.reverse().map(({ row }) => row) };
}

export function hasGoogleSheetsConfig() {
  return Boolean(
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL &&
      process.env.GOOGLE_SHEETS_PRIVATE_KEY
  );
}

function columnLetter(index: number) {
  let letters = "";
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) {
    letters = String.fromCharCode(65 + (i % 26)) + letters;
  }
  return letters;
}

type StockColumns = Pick<ReturnType<typeof parseProductionSheets>, "quantityColumns" | "stockStatusColumns" | "tabs">;
type SheetCellWrite = { range: string; values: (string | number)[][] };
type StockCellChange = Pick<StockRow, "row" | "tab"> & { from: number; to: number };

function stockCellWrites(columns: StockColumns, sheet: InventoryTab, row: number, quantity: number) {
  if (sheet === "Used Laptop") return [];
  const title = columns.tabs?.[sheet]?.title ?? sheet;
  const write = (column: number, value: string | number): SheetCellWrite =>
    ({ range: `'${title}'!${columnLetter(column)}${row}`, values: [[value]] });
  const quantityColumn = columns.quantityColumns[sheet];
  if (quantityColumn === undefined) throw badRequest(`Unable to find the quantity column in "${title}".`);
  const cells = [write(quantityColumn, quantity)];
  const statusColumn = columns.stockStatusColumns[sheet];
  if (statusColumn !== undefined) cells.push(write(statusColumn, quantity === 1 ? "Y" : "N"));
  return cells;
}

export type SheetQuantityUpdate = {
  units?: LaptopSheetUnit[];
  sourceKey: string;
  sheet: ProductionSheetName;
  cells: StockCellChange[];
  /** Units that could not be deducted because the workbook rows held less
   *  stock than the storefront sold (workbook was already behind). */
  shortfall: number;
  /** The product's workbook total after this write. Callers persist it as the
   *  new sync baseline so the next import does not re-apply the deduction. */
  sheetQuantityAfter: number;
};

/**
 * Deducts ordered units from the workbook and updates their stock flags.
 * Rows are re-read at call time so the
 * deduction applies to the workbook's current numbers, walking a product's
 * source rows top-down until the ordered quantity is covered.
 *
 * Callers treat this as best-effort: the database transaction has already
 * committed, so a failure here must never fail the order.
 */
export async function decrementSheetQuantities(
  items: { sourceKey: string; quantity: number; units?: LaptopSheetUnit[] }[]
) {
  const wanted = items.filter((item) => item.quantity > 0);
  if (wanted.length === 0) return [];

  const { spreadsheetId } = getGoogleSheetsConfig();
  const sheet = await fetchProductsSheet();
  const bySourceKey = new Map(
    sheet.products.map((product) => [product.sourceKey, product])
  );
  const updates: SheetQuantityUpdate[] = [];
  const data: SheetCellWrite[] = [];

  for (const item of wanted) {
    const product = bySourceKey.get(item.sourceKey);

    if (!product) {
      updates.push({
        sourceKey: item.sourceKey,
        sheet: "Laptops",
        cells: [],
        shortfall: item.quantity,
        sheetQuantityAfter: 0,
      });
      continue;
    }

    const cells: SheetQuantityUpdate["cells"] = [];
    let remaining = item.quantity;

    const assigned = product.unitInventory
      ? allocatedSheetRows(product, item.units ?? [], item.quantity)
      : product.rowQuantities;
    for (const rowQuantity of assigned) {
      if (remaining <= 0) break;

      const deduction = Math.min(rowQuantity.quantity, remaining);
      if (deduction <= 0) continue;

      remaining -= deduction;
      cells.push({
        row: rowQuantity.row,
        ...(rowQuantity.tab ? { tab: rowQuantity.tab } : {}),
        from: rowQuantity.quantity,
        to: rowQuantity.quantity - deduction,
      });
      data.push(...stockCellWrites(sheet, rowQuantity.tab ?? product.sourceSheet, rowQuantity.row, rowQuantity.quantity - deduction));
    }

    updates.push({
      ...(item.units ? { units: item.units } : {}),
      sourceKey: item.sourceKey,
      sheet: product.sourceSheet,
      cells,
      shortfall: remaining,
      sheetQuantityAfter: Math.max(
        0,
        (product.stockQuantity ?? 0) - (item.quantity - remaining)
      ),
    });
  }

  await writeQuantityCells(
    spreadsheetId,
    data,
    "Unable to write order quantities back to the production Google Sheet."
  );

  return updates;
}

/** Writes stock quantities and flags together in one request. */
async function writeQuantityCells(
  spreadsheetId: string,
  data: SheetCellWrite[],
  failureMessage: string
) {
  if (data.length === 0) return;

  const accessToken = await getAccessToken();
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ valueInputOption: "RAW", data }),
      cache: "no-store",
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    console.error("[google-sheets] quantity write-back failed", {
      status: response.status,
    });
    throw badRequest(failureMessage);
  }
}

// ---------------------------------------------------------------------------
// Restocking a cancelled order
// ---------------------------------------------------------------------------

/** Units to put back for one product, optionally naming the rows they came from. */
export type SheetRestockItem = {
  sourceKey: string;
  quantity: number;
  rows?: { row: number; quantity: number }[];
  units?: LaptopSheetUnit[];
};

/** Resolve durable serial identities against today's row positions. */
export function allocatedSheetRows(product: ProductSheetRow, units: LaptopSheetUnit[], quantity: number) {
  if (units.length !== quantity || new Set(units.map(unit => unit.key)).size !== quantity) {
    throw badRequest("The order must reserve one distinct laptop serial per purchased unit.");
  }
  return units.flatMap(unit => {
    const current = product.sheetUnits?.find(candidate => candidate.key === unit.key);
    return current ? [{ row: current.row, quantity: current.quantity, ...(current.tab ? { tab: current.tab } : {}) }] : [];
  });
}

export type SheetDeductionRecord = { items: SheetRestockItem[] };

/**
 * What a checkout actually removed from the workbook, per product and row.
 * Stored in the audit log so a cancellation can put back exactly those units
 * -- and nothing, if the deduction never reached the sheet.
 */
export function sheetDeductionRecord(
  updates: SheetQuantityUpdate[]
): SheetDeductionRecord {
  return {
    items: updates
      .filter((update) => update.cells.length > 0)
      .map((update) => {
        const rows = update.cells.map((cell) => ({
          row: cell.row,
          quantity: cell.from - cell.to,
        }));
        return {
          sourceKey: update.sourceKey,
          ...(update.units ? { units: update.units } : {}),
          quantity: rows.reduce((sum, row) => sum + row.quantity, 0),
          rows,
        };
      })
      .filter((item) => item.quantity > 0),
  };
}

/** Reads a stored deduction record back, dropping anything malformed. */
export function readSheetDeductionRecord(value: unknown): SheetRestockItem[] {
  const items = (value as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];

  return items.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { sourceKey, quantity, rows, units } = item as Record<string, unknown>;

    if (
      typeof sourceKey !== "string" ||
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity <= 0
    ) {
      return [];
    }

    const safeRows = Array.isArray(rows)
      ? rows.flatMap((entry) => {
          const row = (entry ?? {}) as Record<string, unknown>;
          return typeof row.row === "number" &&
            Number.isInteger(row.row) &&
            typeof row.quantity === "number" &&
            Number.isInteger(row.quantity) &&
            row.quantity > 0
            ? [{ row: row.row, quantity: row.quantity }]
            : [];
        })
      : undefined;

    return [{ sourceKey, quantity, rows: safeRows, ...(Array.isArray(units) ? { units: units as LaptopSheetUnit[] } : {}) }];
  });
}

/**
 * Decides which cells receive restored units: first the rows the units were
 * taken from (while they still belong to the product), then any remainder on
 * the product's first row. Pure, so it can be tested without Google.
 */
export function planSheetRestock(
  currentRows: StockRow[],
  quantity: number,
  preferredRows: { row: number; quantity: number }[] = [],
  unitInventory = false
) {
  if (unitInventory) {
    let remaining = Math.max(0, Math.floor(quantity));
    const cells = currentRows.flatMap(row => {
      if (row.quantity !== 0 || remaining <= 0) return [];
      remaining -= 1;
      return [{ row: row.row, ...(row.tab ? { tab: row.tab } : {}), from: 0, to: 1 }];
    });
    return { cells, unrestored: remaining };
  }
  const additions = new Map<number, number>();
  const knownRows = new Set(currentRows.map((row) => row.row));
  let remaining = Math.max(0, Math.floor(quantity));

  for (const preferred of preferredRows) {
    if (remaining <= 0) break;
    // The sheet may have been edited since checkout; never write to a row that
    // no longer belongs to this product.
    if (!knownRows.has(preferred.row)) continue;

    const amount = Math.min(preferred.quantity, remaining);
    if (amount <= 0) continue;

    additions.set(preferred.row, (additions.get(preferred.row) ?? 0) + amount);
    remaining -= amount;
  }

  if (remaining > 0 && currentRows.length > 0) {
    const firstRow = currentRows[0].row;
    additions.set(firstRow, (additions.get(firstRow) ?? 0) + remaining);
    remaining = 0;
  }

  const cells: StockCellChange[] = currentRows.flatMap((row) => {
    const added = additions.get(row.row);
    return added
      ? [{ row: row.row, from: row.quantity, to: row.quantity + added }]
      : [];
  });

  return { cells, unrestored: remaining };
}

/**
 * Adds a cancelled order's units back to the workbook's quantity cells.
 *
 * Rows are re-read at call time so the addition applies to the sheet's current
 * numbers. In the returned updates, `shortfall` is the units that could NOT be
 * put back (the product is no longer in the sheet).
 *
 * Callers treat this as best-effort: the cancellation has already committed.
 */
export async function incrementSheetQuantities(items: SheetRestockItem[]) {
  // One entry per product, so two cells are never planned from the same
  // stale snapshot.
  const grouped = new Map<string, SheetRestockItem>();
  for (const item of items) {
    if (item.quantity <= 0) continue;
    const current = grouped.get(item.sourceKey);
    grouped.set(
      item.sourceKey,
      current
        ? {
            sourceKey: item.sourceKey,
            quantity: current.quantity + item.quantity,
            rows: [...(current.rows ?? []), ...(item.rows ?? [])],
            units: [...(current.units ?? []), ...(item.units ?? [])],
          }
        : { ...item }
    );
  }

  if (grouped.size === 0) return [];

  const { spreadsheetId } = getGoogleSheetsConfig();
  const sheet = await fetchProductsSheet();
  const { products } = sheet;
  const bySourceKey = new Map(
    products.map((product) => [product.sourceKey, product])
  );
  const byUnit = new Map(products.flatMap(product =>
    (product.sheetUnits ?? []).map(unit => [unit.key, product] as const)
  ));
  const updates: SheetQuantityUpdate[] = [];
  const data: SheetCellWrite[] = [];

  for (const item of grouped.values()) {
    const product = bySourceKey.get(item.sourceKey) ?? byUnit.get(item.sourceKey)
      ?? (item.units?.[0] ? byUnit.get(item.units[0].key) : undefined);

    if (!product) {
      updates.push({
        sourceKey: item.sourceKey,
        sheet: "Laptops",
        cells: [],
        shortfall: item.quantity,
        sheetQuantityAfter: 0,
      });
      continue;
    }

    const legacyUnit = product.sheetUnits?.find(unit => unit.key === item.sourceKey);
    const preferred = product.unitInventory && item.units
      ? allocatedSheetRows(product, item.units, item.quantity)
      : legacyUnit ? [{ row: legacyUnit.row, quantity: legacyUnit.quantity }] : product.rowQuantities;
    const { cells, unrestored } = planSheetRestock(
      preferred,
      item.quantity,
      item.rows,
      product.unitInventory
    );

    for (const cell of cells) {
      data.push(...stockCellWrites(sheet, cell.tab ?? product.sourceSheet, cell.row, cell.to));
    }

    updates.push({
      sourceKey: item.sourceKey,
      sheet: product.sourceSheet,
      cells,
      shortfall: unrestored,
      sheetQuantityAfter:
        (product.stockQuantity ?? 0) + (item.quantity - unrestored),
    });
  }

  await writeQuantityCells(
    spreadsheetId,
    data,
    "Unable to add cancelled order quantities back to the production Google Sheet."
  );

  return updates;
}

// ---------------------------------------------------------------------------
// Admin sets a product's stock quantity
// ---------------------------------------------------------------------------

/**
 * Changes a product's rows so they add up to `target`. Units added go on the
 * first row (like a restock); units removed come off rows top-down (like a
 * sale). Only cells that change are returned. Pure, so it can be tested
 * without Google.
 */
export function planSheetQuantitySet(
  currentRows: StockRow[],
  target: number,
  unitInventory = false
) {
  const wanted = Math.max(0, Math.floor(target));
  const total = currentRows.reduce((sum, row) => sum + Math.max(0, row.quantity), 0);
  const cells: StockCellChange[] = [];

  if (currentRows.length === 0 || wanted === total) return { cells, total };

  if (wanted > total) {
    if (unitInventory) {
      let remaining = wanted - total;
      for (const row of currentRows) {
        if (remaining <= 0) break;
        if (row.quantity !== 0) continue;
        cells.push({ row: row.row, ...(row.tab ? { tab: row.tab } : {}), from: 0, to: 1 });
        remaining -= 1;
      }
      if (remaining > 0) throw badRequest("Add a new Code/SN row for each additional laptop.");
      return { cells, total };
    }
    const first = currentRows[0];
    cells.push({
      row: first.row,
      from: first.quantity,
      to: Math.max(0, first.quantity) + (wanted - total),
    });
    return { cells, total };
  }

  let remaining = total - wanted;
  for (const row of currentRows) {
    if (remaining <= 0) break;
    const removal = Math.min(Math.max(0, row.quantity), remaining);
    if (removal <= 0) continue;
    remaining -= removal;
    cells.push({ row: row.row, ...(row.tab ? { tab: row.tab } : {}), from: row.quantity, to: row.quantity - removal });
  }

  return { cells, total };
}

export type SheetQuantitySetResult =
  | { status: "not_in_sheet" }
  | {
      status: "updated";
      sheet: ProductionSheetName;
      cells: StockCellChange[];
      /** The product's sheet total before the write (may include unsynced edits). */
      sheetQuantityBefore: number;
      sheetQuantityAfter: number;
    };

/**
 * Makes a product's quantity cells in the workbook add up to exactly the
 * number the admin entered. Rows are re-read at call time. Unlike the order
 * write-backs this is NOT best-effort: it throws when the write fails, so the
 * caller can refuse to save a stock number the sheet does not have (the next
 * sync would undo it).
 */
export async function setSheetProductQuantity(
  sourceKey: string,
  target: number
): Promise<SheetQuantitySetResult> {
  const { spreadsheetId } = getGoogleSheetsConfig();
  const sheet = await fetchProductsSheet();
  const product = sheet.products.find((item) => item.sourceKey === sourceKey);

  if (!product) return { status: "not_in_sheet" };

  if (product.unitInventory && (!Number.isInteger(target) || target < 0 || target > product.rowQuantities.length)) {
    throw badRequest(`This model has ${product.rowQuantities.length} physical laptop rows. Stock must be between 0 and that total.`);
  }
  const { cells, total } = planSheetQuantitySet(product.rowQuantities, target, product.unitInventory);

  await writeQuantityCells(
    spreadsheetId,
    cells.flatMap((cell) => stockCellWrites(sheet, cell.tab ?? product.sourceSheet, cell.row, cell.to)),
    "Unable to write the new stock quantity to the production Google Sheet."
  );

  return {
    status: "updated",
    sheet: product.sourceSheet,
    cells,
    sheetQuantityBefore: total,
    sheetQuantityAfter: Math.max(0, Math.floor(target)),
  };
}
