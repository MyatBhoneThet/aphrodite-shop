import { createHash, createSign } from "crypto";
import type { Product, ProductType } from "../data/products";
import { badRequest, conflict } from "./errors";
import { isLaptopSheet, type LaptopSheetName, productionSheetNames, productionSheetTitle, sheetProductColumns, type ProductionSheetName } from "./production-sheet-names";
import { normalizeGallery, normalizeSheetPhotoModel, sheetGallery } from "./product-gallery";
import { parsePromotionDate, type Promotion } from "./promotions";

type SheetsValueRange = {
  range?: string;
  values?: unknown[][];
};

type SheetsBatchGetResponse = {
  valueRanges?: SheetsValueRange[];
};

export { isProductionSheetName, type ProductionSheetName } from "./production-sheet-names";

type SheetRowStock = { quantity: number; sheetQuantity?: number; statusAllowsSale?: boolean };
type SheetRowQuantity = SheetRowStock & { row: number };
export type LaptopSheetUnit = SheetRowQuantity & { key: string; code: string; serialNumber: string };

function rawSheetQuantity(row: SheetRowStock) {
  return row.sheetQuantity ?? row.quantity;
}

/** Retry database-reserved unit changes after a prior sheet write failed. */
export async function writePendingLaptopUnits(units: (LaptopSheetUnit & { pending_quantity?: number })[]) {
  const pending = units.filter(unit => unit.pending_quantity === 0 || unit.pending_quantity === 1);
  if (!pending.length) return;
  const { spreadsheetId } = getGoogleSheetsConfig();
  const values = await fetchProductsSheet();
  const current = new Map(values.products.flatMap(product =>
    (product.sheetUnits ?? []).map(unit => [unit.key, { unit, sheet: product.sourceSheet }] as const)
  ));
  await writeQuantityCells(spreadsheetId, pending.flatMap(unit => {
    const row = current.get(unit.key);
    if (!row || rawSheetQuantity(row.unit) === unit.pending_quantity) return [];
    const column = columnLetter(values.quantityColumns[row.sheet]);
    return [{ range: sheetRange(row.sheet, `${column}${row.unit.row}`), values: [[unit.pending_quantity!]] }];
  }), "Reserved laptop serials are safe in the database, but their sheet availability could not be updated. The next sync will retry.");
}

export type ProductSheetRow = Omit<Product, "id"> & {
  /** The workbook's Model cell, independent of display names and stock keys. */
  photoModel: string | null;
  /** Compact laptop rows represent one individually identified physical unit. */
  unitInventory?: boolean;
  sheetUnits?: LaptopSheetUnit[];
  /** Undefined = legacy sheet: preserve tiers. Null = explicitly not enabled. */
  sheetWholesale?: { unitPrice: number; minQuantity: number } | null;
  /** The separate per-unit price for approved B2B accounts. */
  sheetB2B?: { unitPrice: number; minQuantity: 1 } | null;
  rowNumber: number;
  sourceKey: string;
  sourceSheet: ProductionSheetName;
  sourceRows: number[];
  /** Per-source-row inventory, used to write order deductions back to the
   *  workbook's quantity cells. */
  rowQuantities: SheetRowQuantity[];
};

export type ProductionSkippedRow = {
  sheet: ProductionSheetName;
  rowNumber: number;
  reason: string;
};

export type ProductionSheetsValues = Record<ProductionSheetName, unknown[][]>;

const tokenUrl = "https://oauth2.googleapis.com/token";
// Read-write: checkout writes the reduced quantity back to the workbook.
const sheetsScope = "https://www.googleapis.com/auth/spreadsheets";
const DEFAULT_PRODUCTION_SPREADSHEET_ID =
  "1bQ3SVyRh5CD20JKCX-YWv0M30NdpTCafIfoDEI8NlN4";
// The production workbook spans several thousand inventory rows across four
// tabs, so allow enough time for one authenticated batch response.
const GOOGLE_API_TIMEOUT_MS = 30_000;
const DEFAULT_PRODUCT_IMAGE = "/products/production-placeholder.svg";

function sheetRange(sheet: ProductionSheetName, cells: string) {
  return `'${productionSheetTitle(sheet)}'!${cells}`;
}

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
}: {
  clientEmail: string;
  privateKey: string;
}, scope: string) {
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
  const assertion = signJwt(config, scope);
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

function parseUnitAvailability(value: unknown, row: number, sheet: LaptopSheetName) {
  const text = cleanText(value);
  if (text !== "0" && text !== "1") {
    throw badRequest(`${productionSheetTitle(sheet)} row ${row}: QTY must be 0 (out of stock) or 1 (in stock).`);
  }
  return Number(text);
}

function stockStatusColumn(headers: string[], rawHeaders: unknown[]) {
  return rawHeaders.some(cell => normalizeHeader(cell) === "qty") ? headers.indexOf("in_stock_status") : -1;
}

function sheetRowStock(quantity: number, quantityCell: unknown, status: unknown | undefined): SheetRowStock {
  if (status === undefined) return { quantity };
  const statusAllowsSale = cleanText(status).toUpperCase() === "P";
  return {
    quantity: statusAllowsSale && cleanText(quantityCell) === "1" ? 1 : 0,
    sheetQuantity: quantity,
    statusAllowsSale,
  };
}

function updatedWholesalePrice(value: unknown, retail: number, minQuantity: number): ProductSheetRow["sheetWholesale"] {
  const price = parsePrice(value);
  if (!price || price > 2147483647 || retail <= 0 || price > retail) return null;
  return { unitPrice: price, minQuantity };
}

function normalizeProductionHeaders(cells: unknown[], sheet: ProductionSheetName) {
  const raw = cells.map(normalizeHeader);
  const laptop = isLaptopSheet(sheet);
  const classification = raw.includes("classification") ? "classification" : "classicification";
  const compact = raw.includes("in_stock_status") && raw.includes("qty") && raw.includes("model");
  const legacyCompactInventory = !laptop && raw.includes("stock_status") && raw.includes("qty") && raw.includes("retail_price");
  // The Used Laptop tab leaves the code header blank between Buying Date and Grade.
  const usedCodeIndex = sheet === "Used Laptops" && !raw.includes("code") && raw.includes("tag_2") && raw.includes("sn")
    ? raw.findIndex((header, index) => !header && raw[index - 1] === "buying_date" && raw[index + 1] === "grade")
    : -1;

  return raw.map((header, index) => {
    if (index === usedCodeIndex) return "code";
    if (sheet === "Used Laptops" && header === "closing_stock_qty") return "qty";
    if (header === "retail_price" && (laptop || compact || legacyCompactInventory) && !raw.includes("retail_price_mmk")) return "retail_price_mmk";
    if (laptop && header === "specs_details") return "specs_detail";
    if (compact && sheet === "Laptops" && header === "pur_no" && !raw.includes("code") && raw.includes("sn")) return "code";
    if (compact && header === classification) {
      if (sheet === "Laptops" && !raw.includes("grade")) return "grade";
      if (!laptop && !raw.includes("category")) return "category";
    }
    if (compact && !laptop) {
      if (header === "qty") return "closing_qty";
      if (header === "specs_details" && !raw.includes("specs")) return "specs";
      if (sheet === "PC Parts" && header === "model" && !raw.includes("description")) return "description";
    }
    if (legacyCompactInventory && header === "qty" && !raw.some(name => name.startsWith("closing"))) return "closing_qty";
    return header;
  });
}

function findHeaderRow(
  values: unknown[][],
  sheet: ProductionSheetName,
  requiredHeaders: string[]
) {
  const searchLimit = Math.min(values.length, 20);

  for (let index = 0; index < searchLimit; index += 1) {
    const headers = normalizeProductionHeaders(values[index] ?? [], sheet);
    if (isLaptopSheet(sheet) && headers.includes("code") && headers.includes("sn")) {
      if (requiredHeaders.every(header => header === "pur_no" || headers.includes(header))) {
        return { headers, index };
      }
    }
    if (requiredHeaders.every((header) => headers.includes(header))) {
      return { headers, index };
    }
  }

  throw badRequest(
    `${productionSheetTitle(sheet)}: unable to find the expected production header row (${requiredHeaders.join(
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
    throw badRequest(`${productionSheetTitle(sheet)}: required column "${header}" is missing.`);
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
    throw badRequest(`${productionSheetTitle(sheet)}: required column "${label}" is missing.`);
  }

  return groupedIndex;
}

function createSourceKey(sheet: ProductionSheetName, identity: string[], kind?: "pool" | "unit") {
  const normalizedIdentity = identity
    .map((part) => cleanText(part).toLowerCase())
    .join("\u001f");
  const digest = createHash("sha256")
    .update(normalizedIdentity)
    .digest("hex")
    .slice(0, 24);
  // Both laptop tabs use the database's serial-pool allocation triggers.
  if (sheet === "Used Laptops" && kind) return `production:laptops:${kind}:used:${digest}`;
  const sheetSlug = sheet.toLowerCase().replace(/\s+/g, "-");

  return ["production", sheetSlug, kind, digest].filter(Boolean).join(":");
}

function findSpecPart(parts: string[], pattern: RegExp) {
  return parts.find((part) => pattern.test(part));
}

function laptopSpecifications(detail: string, warranty: string) {
  const parts = detail
    .split(/[•/]/)
    .map((part) => cleanText(part))
    .filter(Boolean);
  const cpu = findSpecPart(parts, /\b(intel|amd|apple|ryzen|core)\b/i);
  const ram = findSpecPart(parts, /\b(ram|memory|ddr\d*)\b/i)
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

export function readSheetB2B(headers: string[], cells: unknown[]): ProductSheetRow["sheetB2B"] {
  const index = headers.indexOf("b2b_price_update");
  if (index < 0) return undefined;
  const unitPrice = parsePrice(cells[index]);
  return unitPrice && unitPrice <= 2147483647 ? { unitPrice, minQuantity: 1 } : null;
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
  photoModel,
  name,
  type,
  category,
  brand,
  price,
  rowStock,
  specs,
  fullSpecs,
  sheetWholesale,
  sheetB2B,
}: {
  rowNumber: number;
  sourceKey: string;
  sourceSheet: ProductionSheetName;
  photoModel: unknown;
  name: string;
  type: ProductType;
  category: string;
  brand: string;
  price: number;
  rowStock: SheetRowStock;
  specs: Product["specs"];
  fullSpecs: Product["fullSpecs"];
  sheetWholesale?: ProductSheetRow["sheetWholesale"];
  sheetB2B?: ProductSheetRow["sheetB2B"];
}): ProductSheetRow {
  const stockQuantity = rowStock.quantity;
  return {
    rowNumber,
    sourceRows: [rowNumber],
    rowQuantities: [{ row: rowNumber, ...rowStock }],
    sourceKey,
    sourceSheet,
    photoModel: normalizeSheetPhotoModel(photoModel),
    sheetWholesale,
    sheetB2B,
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

function parseLaptops(values: unknown[][], sheet: LaptopSheetName, skippedRows: ProductionSkippedRow[]) {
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
  const stockStatusIndex = stockStatusColumn(headers, values[headerIndex]);
  const retailMmkIndex = requireColumn(headers, sheet, "retail_price_mmk");
  const unitInventory = headers.includes("code") && headers.includes("sn");
  const ambiguousIdentities = new Set<string>();
  if (unitInventory) {
    const seen = new Set<string>();
    for (const cells of values.slice(headerIndex + 1)) {
      if (!cleanText(cells[modelIndex]) && !cleanText(cells[modelNumberIndex])) continue;
      for (const field of ["code", "sn"]) {
        const identity = field + ":" + cleanText(cells[headers.indexOf(field)]).toLowerCase();
        if (seen.has(identity)) ambiguousIdentities.add(identity);
        seen.add(identity);
      }
    }
  }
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
    const sheetQuantity = unitInventory
      ? parseUnitAvailability(cells[quantityIndex], rowNumber, sheet)
      : parseQuantity(cells[quantityIndex]);
    const rowStock = sheetRowStock(sheetQuantity, cells[quantityIndex], stockStatusIndex >= 0 ? cells[stockStatusIndex] ?? "" : undefined);
    const code = cleanText(cells[headers.indexOf("code")]);
    const serial = cleanText(cells[headers.indexOf("sn")]);
    if (unitInventory && (!code || !serial || ambiguousIdentities.has("code:" + code.toLowerCase()) || ambiguousIdentities.has("sn:" + serial.toLowerCase()))) {
      skippedRows.push({ sheet, rowNumber, reason: "Missing or duplicate laptop Code/SN." });
      return;
    }
    const unitKey = createSourceKey(sheet, [code, serial], "unit");
    const grade = cleanText(cells[headers.indexOf("grade")]);
    const condition = sheet === "Used Laptops"
      ? [cleanText(cells[headers.indexOf("condition")]) || "Used", grade].filter(Boolean).join(" · ")
      : grade;
    const sourceKey = unitInventory
      ? createSourceKey(sheet, [brand, modelNumber || name, condition, warranty, specFingerprint(detail)], "pool")
      : createSourceKey(sheet, [brand, modelNumber || name]);
    const { specs, fullSpecs } = laptopSpecifications(detail, warranty);
    if (condition) Object.assign(fullSpecs, { condition });
    const deliveryStatus = cleanText(cells[headers.indexOf("status")]);
    if (deliveryStatus) Object.assign(fullSpecs, { deliveryStockLocations: [{ status: deliveryStatus, quantity: rowStock.quantity }] });
    Object.assign(fullSpecs, { promotion: readSheetPromotion(headers, cells, price), gallery: sheetGallery(headers, cells), photoSource: cleanText(cells[headers.indexOf("photo_source_url")]) });

    rows.push({
      spec: detail,
      product: productRow({
        rowNumber,
        sourceKey,
        sourceSheet: sheet,
        photoModel: cells[modelIndex],
        name,
        sheetWholesale: unitInventory && sheet === "Laptops"
          ? updatedWholesalePrice(cells[requireColumn(headers, sheet, "wholesale_si_price_update")], price, 1)
          : readSheetWholesale(headers, cells, price),
        sheetB2B: readSheetB2B(headers, cells),
        type: "laptop",
        category: "Laptop",
        brand,
        price,
        rowStock,
        specs,
        fullSpecs,
      }),
    });
    if (unitInventory) Object.assign(rows[rows.length - 1].product, {
      unitInventory: true,
      sheetUnits: [{ key: unitKey, code, serialNumber: serial, row: rowNumber, ...rowStock }],
    });
  });

  return { rows, quantityColumnIndex: quantityIndex };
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
  // PC Components can normalize Model to Description for its display name.
  const photoModelIndex = values[headerIndex].findIndex(cell => normalizeHeader(cell) === "model");
  const nameIndex = requireColumn(
    headers,
    sheet,
    sheet === "Accessories" ? "model" : "description"
  );
  const modelNumberIndex =
    sheet === "Accessories"
      ? requireColumn(headers, sheet, "model_no")
      : undefined;
  const specsIndex =
    sheet === "Accessories" ? requireColumn(headers, sheet, "specs") : headers.indexOf("specs");
  const warrantyIndex =
    sheet === "Accessories" ? requireColumn(headers, sheet, "warranty") : headers.indexOf("warranty");
  const wholesaleIndex = headers.indexOf("wholesale_si_price_update");
  const stockStatusIndex = stockStatusColumn(headers, values[headerIndex]);
  const closingQuantityIndex = requireInventoryColumn({
    values,
    headerIndex,
    headers,
    sheet,
    directAliases: ["closingqty", "closing_qty", "closing_stock_qty"],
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
    const modelNumber =
      modelNumberIndex === undefined ? "" : cleanText(cells[modelNumberIndex]);
    const detail = cleanText(cells[specsIndex]) || name;
    const warranty = cleanText(cells[warrantyIndex]);
    const rowStock = sheetRowStock(
      parseQuantity(cells[closingQuantityIndex]),
      cells[closingQuantityIndex],
      stockStatusIndex >= 0 ? cells[stockStatusIndex] ?? "" : undefined
    );
    const legacyWholesale = readSheetWholesale(headers, cells, price);
    const { specs, fullSpecs } = detailSpecifications(detail, warranty);
    Object.assign(fullSpecs, { promotion: readSheetPromotion(headers, cells, price), gallery: sheetGallery(headers, cells), photoSource: cleanText(cells[headers.indexOf("photo_source_url")]) });

    rows.push({
      // Keep PC component identities based on brand, category and model name.
      spec: sheet === "Accessories" ? cleanText(cells[specsIndex]) : "",
      product: productRow({
        rowNumber,
        sourceKey: createSourceKey(sheet, [
          brand,
          category,
          modelNumber || name,
        ]),
        sourceSheet: sheet,
        photoModel: cells[photoModelIndex],
        name,
        sheetWholesale: wholesaleIndex === -1 || legacyWholesale !== undefined
          ? legacyWholesale
          : updatedWholesalePrice(cells[wholesaleIndex], price, 3),
        sheetB2B: readSheetB2B(headers, cells),
        type: "accessory",
        category,
        brand,
        price,
        rowStock,
        specs,
        fullSpecs,
      }),
    });
  });

  return { rows, quantityColumnIndex: closingQuantityIndex };
}

/** One workbook row, with the raw specs text used to tell versions apart. */
type SheetSourceRow = { product: ProductSheetRow; spec: string };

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
  const conflictingModels = new Set<string>();

  for (const row of rows) {
    const current = products.get(row.sourceKey);

    if (!current) {
      products.set(row.sourceKey, { ...row });
      continue;
    }

    if (current.photoModel && row.photoModel && current.photoModel !== row.photoModel) conflictingModels.add(row.sourceKey);
    current.photoModel ??= row.photoModel;
    const deliveryStockLocations = [...(current.fullSpecs.deliveryStockLocations ?? []), ...(row.fullSpecs.deliveryStockLocations ?? [])];
    current.sourceRows.push(...row.sourceRows);
    current.rowQuantities.push(...row.rowQuantities);
    if (row.sheetUnits) current.sheetUnits = [...(current.sheetUnits ?? []), ...row.sheetUnits];
    current.stockQuantity =
      (current.stockQuantity ?? 0) + (row.stockQuantity ?? 0);
    current.stock = current.stockQuantity > 0 ? "In Stock" : "Out of Stock";
    const promotion = current.price === row.price && JSON.stringify(current.fullSpecs.promotion) === JSON.stringify(row.fullSpecs.promotion)
      ? current.fullSpecs.promotion : null;
    current.price = Math.max(current.price, row.price);
    // Conflicting duplicate-row terms are not silently combined into a deal.
    if (JSON.stringify(current.sheetWholesale) !== JSON.stringify(row.sheetWholesale)) current.sheetWholesale = null;
    if (JSON.stringify(current.sheetB2B) !== JSON.stringify(row.sheetB2B)) current.sheetB2B = null;

    if ((row.specs.detail?.length ?? 0) > (current.specs.detail?.length ?? 0)) {
      current.specs = row.specs;
      current.fullSpecs = row.fullSpecs;
    }
    current.fullSpecs = { ...current.fullSpecs, promotion, ...(deliveryStockLocations.length ? { deliveryStockLocations } : {}) };
  }

  const sorted = [...products.values()].sort((left, right) => left.sourceKey.localeCompare(right.sourceKey));
  for (const key of conflictingModels) products.get(key)!.photoModel = null;
  return { products: sorted, conflictingModels };
}

export function parseProductionSheets(values: ProductionSheetsValues) {
  const skippedRows: ProductionSkippedRow[] = [];
  const laptops = parseLaptops(values.Laptops, "Laptops", skippedRows);
  const usedLaptops = parseLaptops(values["Used Laptops"], "Used Laptops", skippedRows);
  const accessories = parseInventorySheet(
    values.Accessories,
    "Accessories"
  );
  const pcParts = parseInventorySheet(values["PC Parts"], "PC Parts");
  const sourceRows = [...laptops.rows, ...usedLaptops.rows, ...accessories.rows, ...pcParts.rows];
  const specVariants = splitSpecVariants(sourceRows);
  const sourceProducts = sourceRows.map((row) => row.product);
  const quantityColumns: Record<ProductionSheetName, number> = {
    Laptops: laptops.quantityColumnIndex,
    "Used Laptops": usedLaptops.quantityColumnIndex,
    Accessories: accessories.quantityColumnIndex,
    "PC Parts": pcParts.quantityColumnIndex,
  };
  const { products, conflictingModels } = mergeProductRows(sourceProducts);
  const unknownBrandCount = products.filter(
    (product) => product.brand === "Unknown"
  ).length;
  const distinctPrices = new Set(products.map((product) => product.price));
  const pendingPrices = products.filter((product) => product.price <= 0).length;
  const warnings = [
    ...products.filter(product => conflictingModels.has(product.sourceKey)).map(product =>
      `${productionSheetTitle(product.sourceSheet)} rows ${product.sourceRows.join(", ")} use different Model cells for one listing. Check their Model values to enable its Photo gallery.`
    ),
    ...productionSheetNames.flatMap(sheet => {
      const rows = skippedRows.filter(row => row.sheet === sheet).map(row => row.rowNumber);
      return rows.length ? [`${productionSheetTitle(sheet)}: check missing or repeated Code/SN on rows ${rows.join(", ")}. These rows were excluded.`] : [];
    }),
    ...(pendingPrices ? [`${pendingPrices} products have no positive Retail Price MMK. They will show Price pending and cannot be purchased until priced.`] : []),
    "Products without image data use the production placeholder; later manual image edits are preserved by sync.",
    ...(unknownBrandCount
      ? [`${unknownBrandCount} products have no production brand and use \"Unknown\".`]
      : []),
    ...specVariants.map(
      (group) =>
        `${group.name} (${productionSheetTitle(group.sheet)}) has ${group.versions.length} versions with different specs, shown on one page with version buttons and separate stock: ${group.versions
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
    summary: {
      sourceRows: sourceProducts.length,
      products: products.length,
      skippedRows: skippedRows.length,
      bySheet: productionSheetNames.map((sheet) => ({
        sheet,
        products: products.filter((product) => product.sourceSheet === sheet)
          .length,
        priced: products.filter(product => product.sourceSheet === sheet && product.price > 0).length,
        pendingPrices: products.filter(product => product.sourceSheet === sheet && product.price <= 0).length,
      })),
    },
  };
}

function sheetTitleFromRange(range: string | undefined) {
  return cleanText(range?.split("!")[0]).replace(/^'|'$/g, "");
}

/** Reads the four product tabs exactly as they are in the workbook. */
async function fetchProductionValues() {
  const { spreadsheetId } = getGoogleSheetsConfig();
  const accessToken = await getAccessToken();
  const url = new URL(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet`
  );

  for (const sheet of productionSheetNames) {
    url.searchParams.append("ranges", sheetRange(sheet, "A:BZ"));
  }
  url.searchParams.set("majorDimension", "ROWS");
  url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    cache: "no-store",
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
  const valuesByTitle = new Map(
    (data.valueRanges ?? []).map((valueRange) => [
      sheetTitleFromRange(valueRange.range),
      valueRange.values ?? [],
    ])
  );
  const values = {} as ProductionSheetsValues;

  for (const sheet of productionSheetNames) {
    const title = productionSheetTitle(sheet);
    const sheetValues = valuesByTitle.get(title);
    if (!sheetValues) {
      throw badRequest(`The production workbook is missing the "${title}" tab.`);
    }
    values[sheet] = sheetValues;
  }

  return values;
}

export async function fetchProductsSheet() {
  return parseProductionSheets(await fetchProductionValues());
}

/** Catalog-only read. A missing Photo range must never fail an inventory read. */
export async function fetchPhotoSheet() {
  const { spreadsheetId } = getGoogleSheetsConfig();
  const accessToken = await getAccessToken();
  const range = encodeURIComponent("'Photo'");
  const observedAt = new Date().toISOString();
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Google Sheets returned HTTP ${response.status}.`);
  const data = (await response.json()) as { values?: unknown };
  const values = Array.isArray(data.values)
    ? data.values.slice(1).map(row => Array.isArray(row) ? row.slice(1) : row)
    : data.values;
  return { observedAt, values };
}

export function getGoogleDriveReadToken() {
  return getAccessToken("https://www.googleapis.com/auth/drive.readonly");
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
  laptopUnit?: { code: string; serialNumber: string };
  sheetFields?: {
    statusCode?: string;
    stockStatus?: string;
    b2bPrice?: number;
    wholesalePrice?: number;
  };
};

// Website-only keys of full_specs; they are not product specifications.
const NON_SPEC_KEYS = new Set([
  "code",
  "serialNumber",
  "gallery",
  "galleryManagedBy",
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
  ram: { pattern: /\b(ram|memory|ddr\d*)\b/i, suffix: "RAM" },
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
    isLaptopSheet(sheet)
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
  const stockStatusIndex = stockStatusColumn(headers, values[headerIndex]);
  const unitInventory = isLaptopSheet(sheet) && headers.includes("code") && headers.includes("sn");
  if (unitInventory) {
    parseUnitAvailability(input.stockQuantity, values.length + 1, sheet);
    const code = cleanText(input.laptopUnit?.code) || cleanText(input.fullSpecs?.code);
    const serial = cleanText(input.laptopUnit?.serialNumber) || cleanText(input.fullSpecs?.serialNumber);
    if (!code || !serial) {
      throw badRequest("Enter the Laptop Code and Serial Number (SN) in the Add Product form.");
    }
    set(headers.indexOf("code"), code);
    set(headers.indexOf("sn"), serial);
  } else if (stockStatusIndex >= 0 && quantity > 1) {
    throw badRequest("This tab uses one row per unit. Enter 0 or 1 for QTY.");
  }
  const price = input.price > 0 ? Math.round(input.price) : null;
  const warranty = cleanText((input.fullSpecs as Record<string, unknown> | undefined)?.warranty);
  const detail = specsToSheetDetail(input.specs, input.fullSpecs);

  set(headers.indexOf("pur_no"), `WEB-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`);
  set(requireColumn(headers, sheet, "brand"), cleanText(input.brand));
  set(requireColumn(headers, sheet, "retail_price_mmk"), price);

  if (isLaptopSheet(sheet)) {
    set(headers.indexOf(sheet === "Used Laptops" ? "condition" : "grade"), cleanText(input.fullSpecs?.condition));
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
      set(headers.indexOf("specs"), detail);
      set(headers.indexOf("warranty"), warranty);
    }
    set(
      requireInventoryColumn({
        values,
        headerIndex,
        headers,
        sheet,
        directAliases: ["closingqty", "closing_qty", "closing_stock_qty"],
        groupPrefixes: ["closing_inv", "closing_inventory"],
        subheaderAliases: ["qty", "quantity"],
        label: "Closing Qty",
      }),
      quantity
    );
  }

  const columns: (typeof sheetProductColumns)[ProductionSheetName] = !isLaptopSheet(sheet) && !headers.includes("in_stock_status")
    ? { statusCode: "Status", stockStatus: "Stock status" }
    : sheetProductColumns[sheet];
  for (const field of ["statusCode", "stockStatus", "b2bPrice", "wholesalePrice"] as const) {
    const value = input.sheetFields?.[field];
    if (value === undefined || value === "") continue;

    const column = columns[field];
    if (!column) throw badRequest(`The "${productionSheetTitle(sheet)}" tab does not have a column for this price.`);
    set(requireColumn(headers, sheet, normalizeHeader(column)), value);
  }
  if (stockStatusIndex >= 0 && quantity === 1 && !cleanText(input.sheetFields?.statusCode)) {
    set(stockStatusIndex, "P");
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
  });
  const added = preview.products.find(
    (product) => product.sourceSheet === input.sheet && product.sourceRows.includes(rowNumber)
  );
  if (!added) {
    const issue = preview.skippedRows.find(row => row.sheet === input.sheet && row.rowNumber === rowNumber);
    throw badRequest(issue?.reason ?? "This product could not be placed in the Google Sheet. Check its name.");
  }
  if (added.sourceRows.length > 1 && !added.unitInventory) {
    const others = added.sourceRows.filter((row) => row !== rowNumber).join(", ");
    throw conflict(
      `The "${productionSheetTitle(input.sheet)}" tab already has this product (row ${others}). Change its stock there or edit the existing product instead of adding it again.`
    );
  }

  const accessToken = await getAccessToken();
  const range = sheetRange(input.sheet, `A${rowNumber}`);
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
  const { products } = await fetchProductsSheet();
  const product = products.find((item) => item.sourceKey === sourceKey);
  if (!product) return { status: "not_in_sheet" };

  const accessToken = await getAccessToken();
  const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };
  const metaResponse = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    { headers, cache: "no-store", signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS) }
  );
  const meta = metaResponse.ok
    ? ((await metaResponse.json()) as {
        sheets?: { properties?: { sheetId?: number; title?: string } }[];
      })
    : null;
  const title = productionSheetTitle(product.sourceSheet);
  const sheetId = meta?.sheets?.find((sheet) => sheet.properties?.title === title)?.properties?.sheetId;
  if (sheetId === undefined) {
    throw badRequest(`Unable to find the "${title}" tab in the Google Sheet.`);
  }

  // Bottom row first, so deleting one row never moves the next one.
  const rows = [...new Set(product.sourceRows)].sort((a, b) => b - a);
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        requests: rows.map((row) => ({
          deleteDimension: {
            range: { sheetId, dimension: "ROWS", startIndex: row - 1, endIndex: row },
          },
        })),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    console.error("[google-sheets] product row delete failed", { status: response.status });
    throw badRequest("The product's rows could not be deleted from the Google Sheet.");
  }

  return { status: "deleted", sheet: product.sourceSheet, rows: rows.reverse() };
}

export function hasGoogleSheetsConfig() {
  return Boolean(
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL &&
      process.env.GOOGLE_SHEETS_PRIVATE_KEY
  );
}

export function columnLetter(index: number) {
  let letters = "";
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) {
    letters = String.fromCharCode(65 + (i % 26)) + letters;
  }
  return letters;
}

export type SheetQuantityUpdate = {
  units?: LaptopSheetUnit[];
  sourceKey: string;
  sheet: ProductionSheetName;
  cells: { row: number; from: number; to: number }[];
  /** Units that could not be deducted because the workbook rows held less
   *  stock than the storefront sold (workbook was already behind). */
  shortfall: number;
  /** Change in sellable units when a status code gates the quantity cells. */
  availabilityDelta?: number;
  /** The product's workbook total after this write. Callers persist it as the
   *  new sync baseline so the next import does not re-apply the deduction. */
  sheetQuantityAfter: number;
};

function sheetAvailabilityDelta(rows: SheetRowQuantity[], cells: SheetQuantityUpdate["cells"]) {
  const byRow = new Map(rows.map(row => [row.row, row]));
  return cells.reduce((sum, cell) => {
    const row = byRow.get(cell.row);
    if (row?.statusAllowsSale === false) return sum;
    return sum + (row?.statusAllowsSale ? Number(cell.to === 1) - Number(cell.from === 1) : cell.to - cell.from);
  }, 0);
}

/**
 * Deducts ordered units from the workbook's quantity cells. Rows are re-read at call time so the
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
  const { products, quantityColumns } = await fetchProductsSheet();
  const bySourceKey = new Map(
    products.map((product) => [product.sourceKey, product])
  );
  const updates: SheetQuantityUpdate[] = [];
  const data: { range: string; values: number[][] }[] = [];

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

    const column = columnLetter(quantityColumns[product.sourceSheet]);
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
        from: rowQuantity.quantity,
        to: rowQuantity.quantity - deduction,
      });
      data.push({
        range: sheetRange(product.sourceSheet, `${column}${rowQuantity.row}`),
        values: [[rowQuantity.quantity - deduction]],
      });
    }

    updates.push({
      ...(item.units ? { units: item.units } : {}),
      sourceKey: item.sourceKey,
      sheet: product.sourceSheet,
      cells,
      shortfall: remaining,
      sheetQuantityAfter: Math.max(0, (product.stockQuantity ?? 0) + sheetAvailabilityDelta(product.rowQuantities, cells)),
    });
  }

  await writeQuantityCells(
    spreadsheetId,
    data,
    "Unable to write order quantities back to the production Google Sheet."
  );

  return updates;
}

/** Writes quantity cells in one batch. Shared by deduction and restock. */
async function writeQuantityCells(
  spreadsheetId: string,
  data: { range: string; values: number[][] }[],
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
    return current ? [{ row: current.row, quantity: rawSheetQuantity(current) }] : [];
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
  currentRows: { row: number; quantity: number }[],
  quantity: number,
  preferredRows: { row: number; quantity: number }[] = [],
  unitInventory = false
) {
  if (unitInventory) {
    let remaining = Math.max(0, Math.floor(quantity));
    const cells = currentRows.flatMap(row => {
      if (row.quantity !== 0 || remaining <= 0) return [];
      remaining -= 1;
      return [{ row: row.row, from: 0, to: 1 }];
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

  const cells = currentRows.flatMap((row) => {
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
  const { products, quantityColumns } = await fetchProductsSheet();
  const bySourceKey = new Map(
    products.map((product) => [product.sourceKey, product])
  );
  const updates: SheetQuantityUpdate[] = [];
  const data: { range: string; values: number[][] }[] = [];

  for (const item of grouped.values()) {
    const product = bySourceKey.get(item.sourceKey)
      ?? products.find(candidate => candidate.sheetUnits?.some(unit => unit.key === item.sourceKey));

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

    const column = columnLetter(quantityColumns[product.sourceSheet]);
    const legacyUnit = product.sheetUnits?.find(unit => unit.key === item.sourceKey);
    const statusGated = product.rowQuantities.some(row => row.statusAllowsSale !== undefined);
    const originalRows = new Set(item.rows?.map(row => row.row));
    const binaryRows = statusGated
      ? product.rowQuantities
        .filter(row => row.statusAllowsSale || originalRows.has(row.row))
        .sort((left, right) => Number(originalRows.has(right.row)) - Number(originalRows.has(left.row)))
        .map(row => ({ row: row.row, quantity: rawSheetQuantity(row) }))
      : product.rowQuantities;
    const preferred = product.unitInventory && item.units
      ? allocatedSheetRows(product, item.units, item.quantity)
      : legacyUnit ? [{ row: legacyUnit.row, quantity: rawSheetQuantity(legacyUnit) }] : binaryRows;
    const { cells, unrestored } = planSheetRestock(
      preferred,
      item.quantity,
      item.rows,
      product.unitInventory || statusGated
    );

    for (const cell of cells) {
      data.push({
        range: sheetRange(product.sourceSheet, `${column}${cell.row}`),
        values: [[cell.to]],
      });
    }

    const availabilityDelta = sheetAvailabilityDelta(product.rowQuantities, cells);
    updates.push({
      sourceKey: item.sourceKey,
      sheet: product.sourceSheet,
      cells,
      shortfall: unrestored,
      ...(statusGated ? { availabilityDelta } : {}),
      sheetQuantityAfter: (product.stockQuantity ?? 0) + availabilityDelta,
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
  currentRows: { row: number; quantity: number }[],
  target: number,
  unitInventory = false
) {
  const wanted = Math.max(0, Math.floor(target));
  const total = currentRows.reduce((sum, row) => sum + Math.max(0, row.quantity), 0);
  const cells: { row: number; from: number; to: number }[] = [];

  if (currentRows.length === 0 || wanted === total) return { cells, total };

  if (wanted > total) {
    if (unitInventory) {
      let remaining = wanted - total;
      for (const row of currentRows) {
        if (remaining <= 0) break;
        if (row.quantity !== 0) continue;
        cells.push({ row: row.row, from: 0, to: 1 });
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
    cells.push({ row: row.row, from: row.quantity, to: row.quantity - removal });
  }

  return { cells, total };
}

export type SheetQuantitySetResult =
  | { status: "not_in_sheet" }
  | {
      status: "updated";
      sheet: ProductionSheetName;
      cells: { row: number; from: number; to: number }[];
      /** The product's sheet total before the write (may include unsynced edits). */
      sheetQuantityBefore: number;
      sheetQuantityAfter: number;
      sheetUnits?: LaptopSheetUnit[];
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
  const { products, quantityColumns } = await fetchProductsSheet();
  const product = products.find((item) => item.sourceKey === sourceKey);

  if (!product) return { status: "not_in_sheet" };

  const column = columnLetter(quantityColumns[product.sourceSheet]);
  const statusGated = product.rowQuantities.some(row => row.statusAllowsSale !== undefined);
  const editableRows = statusGated
    ? product.rowQuantities.filter(row => row.statusAllowsSale && rawSheetQuantity(row) <= 1)
    : product.rowQuantities;
  if (statusGated && (!Number.isInteger(target) || target < 0 || target > editableRows.length)) {
    throw badRequest(`Only ${editableRows.length} rows for this product have In-Stock Status P and a valid QTY. Update the workbook to increase available stock.`);
  }
  if (product.unitInventory && (!Number.isInteger(target) || target < 0 || target > product.rowQuantities.length)) {
    throw badRequest(`This model has ${product.rowQuantities.length} physical laptop rows. Stock must be between 0 and that total.`);
  }
  const { cells, total } = planSheetQuantitySet(editableRows, target, product.unitInventory || statusGated);

  await writeQuantityCells(
    spreadsheetId,
    cells.map((cell) => ({
      range: sheetRange(product.sourceSheet, `${column}${cell.row}`),
      values: [[cell.to]],
    })),
    "Unable to write the new stock quantity to the production Google Sheet."
  );

  const quantitiesByRow = new Map(cells.map(cell => [cell.row, cell.to]));
  const sheetUnits = product.sheetUnits?.map(unit => {
    const updatedQuantity = quantitiesByRow.get(unit.row);
    if (updatedQuantity === undefined) return unit;
    return {
      ...unit,
      quantity: updatedQuantity,
      ...(unit.sheetQuantity !== undefined ? { sheetQuantity: updatedQuantity } : {}),
    };
  });
  return {
    status: "updated",
    sheet: product.sourceSheet,
    cells,
    sheetQuantityBefore: total,
    sheetQuantityAfter: Math.max(0, Math.floor(target)),
    ...(sheetUnits ? { sheetUnits } : {}),
  };
}
