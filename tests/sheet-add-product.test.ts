import { generateKeyPairSync } from "node:crypto";
import { productInputSchema } from "../app/lib/validation";
import { describe, expect, it, vi } from "vitest";
import {
  appendSheetProduct,
  buildSheetProductRow,
  deleteSheetProductRows,
  parseProductionSheets,
  setSheetProductQuantity,
  specsToSheetDetail,
  type ProductionSheetsValues,
  type SheetProductInput,
} from "../app/lib/google-sheets";

function row(values: Record<number, unknown>) {
  const cells: unknown[] = [];
  for (const [index, value] of Object.entries(values)) {
    while (cells.length <= Number(index)) cells.push("");
    cells[Number(index)] = value;
  }
  return cells;
}

function workbook(): ProductionSheetsValues {
  return {
    "Used Laptops": [["Code", "SN", "Model No", "Warranty", "Brand", "Model", "Specs ( Details )", "Closing Stock Qty", "Retail Price (MMK)"]],
    Laptops: [
      row({ 0: "Pur No.", 3: "Warranty", 4: "Brand", 5: "Model No", 6: "Model", 7: "Specs (Detail)", 8: "Qty", 17: "Retail Price MMK" }),
      row({ 0: "S1", 4: "Dell", 6: "Latitude 5420", 7: "• Intel Core i5 • 16GB RAM", 8: 4, 17: 900000 }),
    ],
    Accessories: [
      row({ 0: "Pur no", 1: "Remark", 5: "Category", 7: "Model No", 8: "Warranty", 9: "Brand", 10: "Model", 11: "Specs", 24: "ClosingQty", 33: "Retail Price MMK" }),
      row({ 0: "A1", 5: "Mouse", 9: "Logitech", 10: "M90", 24: 3, 33: 20000 }),
    ],
    "PC Parts": [
      row({ 0: "Pur no", 1: "Remark", 7: "Category", 8: "Brand", 9: "Description", 24: "ClosingQty", 33: "Retail Price MMK" }),
      row({ 0: "P1", 7: "SSD", 8: "WD", 9: "WD Green 240GB", 24: 5, 33: 90000 }),
    ],
  };
}

/** Parses the workbook as it would be after the new row is written. */
function addAndParse(input: SheetProductInput) {
  const values = workbook();
  const { rowNumber, cells } = buildSheetProductRow(values[input.sheet], input);
  const parsed = parseProductionSheets({
    ...values,
    [input.sheet]: [...values[input.sheet], cells],
  });
  return {
    rowNumber,
    cells,
    product: parsed.products.find(
      (product) => product.sourceSheet === input.sheet && product.sourceRows.includes(rowNumber)
    ),
  };
}

describe("adding a product to the Google Sheet from the admin panel", () => {
  it("uses the current inventory headers for imports, admin additions and stock writebacks", async () => {
    const compactHeaders = [
      "Remark ZYH", "Buying \nDate", "Remark", "Pur no", "SN", "Model No.", "Warranty", "Classicification",
      "Brand", "Model", "Specs ( Details )", "In-Stock\nStatus", "QTY", "Retail\nPrice",
      "B2B Price update", "Wholesale & SI Price update", "Status", "Sent date", "Arrived\nDate",
    ];
    const usedHeaders = [
      "Remark", "Buying Date", "", "Grade", "TAG 2", "SN", "Model No", "Warranty", "Condition", "Brand",
      "Model", "Specs ( Details )", "In-stk", "Closing Stock Qty", "Retail Price (MMK)",
      "Wholesale Price (MMK)", "Status", "Retail Price",
    ];
    const values: ProductionSheetsValues = {
      Laptops: [[], [], compactHeaders],
      "Used Laptops": [[], usedHeaders],
      Accessories: [[], [], compactHeaders],
      "PC Parts": [[], [], ["", ...compactHeaders]],
    };
    const input = {
      name: "Test model", brand: "Test brand", category: "Test category", price: 100_000, stockQuantity: 1,
      fullSpecs: { detail: "Test detail", warranty: "1 year", condition: "Brand New" },
      laptopUnit: { code: "TEST-CODE", serialNumber: "TEST-SN" },
    };
    for (const sheet of Object.keys(values) as (keyof ProductionSheetsValues)[]) {
      const { cells } = buildSheetProductRow(values[sheet], {
        ...input,
        sheet,
        sheetFields: { statusCode: sheet === "Used Laptops" ? "U" : "P", stockStatus: "BKK", ...(sheet !== "Used Laptops" && { b2bPrice: 50_000, wholesalePrice: 75_000 }) },
      });
      if (sheet === "Used Laptops") {
        expect(cells[2]).toBe("TEST-CODE");
        cells[17] = 500;
      } else {
        const offset = sheet === "PC Parts" ? 1 : 0;
        expect(cells.slice(11 + offset, 17 + offset)).toEqual(["P", 1, 100_000, 50_000, 75_000, "BKK"]);
      }
      values[sheet].push(cells);
    }

    const result = parseProductionSheets(values);
    expect(result.skippedRows).toEqual([]);
    expect(result.products).toHaveLength(4);
    expect(result.quantityColumns).toEqual({ Laptops: 12, "Used Laptops": 13, Accessories: 12, "PC Parts": 13 });
    for (const product of result.products) {
      expect(product).toMatchObject({ price: 100_000, stockQuantity: 1, fullSpecs: { detail: "Test detail", warranty: "1 year" } });
      if (product.sourceSheet === "Used Laptops" || product.sourceSheet === "Laptops") {
        expect(product.sheetUnits).toEqual([expect.objectContaining({ code: "TEST-CODE", serialNumber: "TEST-SN" })]);
      } else {
        expect(product.category).toBe("Test category");
        expect(product.sheetWholesale).toEqual({ unitPrice: 75_000, minQuantity: 3 });
      }
    }
    expect(result.products.find(product => product.sourceSheet === "Laptops")).toMatchObject({
      sheetWholesale: { unitPrice: 75_000, minQuantity: 1 }, fullSpecs: { condition: "Brand New" },
    });

    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    vi.stubEnv("GOOGLE_SHEETS_CLIENT_EMAIL", "test@example.invalid");
    vi.stubEnv("GOOGLE_SHEETS_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const writes: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      const address = String(url);
      if (address.includes("oauth2.googleapis.com")) return Response.json({ access_token: "test-token" });
      if (address.includes("values:batchGet")) return Response.json({ valueRanges: [
        { range: "'New & Clearance Laptops'!A:Z", values: values.Laptops },
        { range: "'Used Laptop'!A:Z", values: values["Used Laptops"] },
        { range: "Accessories!A:Z", values: values.Accessories },
        { range: "'PC Components'!A:Z", values: values["PC Parts"] },
      ] });
      if (!address.includes("values:batchUpdate")) throw new Error("Unexpected Google Sheets request");
      writes.push(...JSON.parse(String(init?.body)).data);
      return Response.json({});
    }));
    try {
      for (const product of result.products) {
        await expect(setSheetProductQuantity(product.sourceKey, 0)).resolves.toMatchObject({ status: "updated" });
      }
      expect(writes).toEqual(expect.arrayContaining([
        { range: "'New & Clearance Laptops'!M4", values: [[0]] },
        { range: "'Used Laptop'!N3", values: [[0]] },
        { range: "'Accessories'!M4", values: [[0]] },
        { range: "'PC Components'!N4", values: [[0]] },
      ]));
      expect(writes).toHaveLength(4);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("adds and deletes a product on the renamed PC Components tab using its existing source keys", async () => {
    const values = workbook();
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    vi.stubEnv("GOOGLE_SHEETS_CLIENT_EMAIL", "test@example.invalid");
    vi.stubEnv("GOOGLE_SHEETS_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const address = String(url);
      if (address.includes("oauth2.googleapis.com")) return Response.json({ access_token: "test-token" });
      if (address.includes("values:batchGet")) return Response.json({ valueRanges: [
        { range: "'New & Clearance Laptops'!A1:Z99", values: values.Laptops },
        { range: "'Used Laptop'!A1:Z99", values: values["Used Laptops"] },
        { range: "Accessories!A1:Z99", values: values.Accessories },
        { range: "'PC Components'!A1:Z99", values: values["PC Parts"] },
      ] });
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        expect(decodeURIComponent(new URL(address).pathname)).toMatch(/\/values\/'PC Components'!A3$/);
        expect(body.range).toBe("'PC Components'!A3");
        values["PC Parts"].push(body.values[0]);
        return Response.json({});
      }
      if (address.includes("?fields=")) return Response.json({ sheets: [
        { properties: { title: "PC Parts", sheetId: 3 } },
        { properties: { title: "PC Components", sheetId: 7 } },
      ] });
      if (address.endsWith(":batchUpdate")) {
        expect(JSON.parse(String(init?.body)).requests).toEqual([{
          deleteDimension: { range: { sheetId: 7, dimension: "ROWS", startIndex: 2, endIndex: 3 } },
        }]);
        return Response.json({});
      }
      throw new Error("Unexpected Google Sheets request");
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(appendSheetProduct({
        sheet: "PC Parts", name: "Kingston 16GB DDR4", brand: "Kingston", category: "RAM", price: 45000, stockQuantity: 2,
      })).resolves.toEqual({ sheet: "PC Parts", row: 3 });
      const added = parseProductionSheets(values).products.find(product => product.name === "Kingston 16GB DDR4");
      expect(added?.sourceKey).toMatch(/^production:pc-parts:/);
      await expect(deleteSheetProductRows(added!.sourceKey)).resolves.toEqual({ status: "deleted", sheet: "PC Parts", rows: [3] });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ["Laptops", ["Remark", "Code", "SN", "Model No.", "Warranty", "Grade", "Brand", "Model", "Specs ( Details )", "In-Stock\nStatus", "QTY", "Retail\nPrice", "B2B Price update", "Wholesale & SI Price update", "Status"], [9, 14], [12, 13]],
    ["Used Laptops", ["Remark", "Buying Date", "Code", "Grade", "TAG 2", "SN", "Model No", "Warranty", "Condition", "Brand", "Model", "Specs ( Details )", "In-stk", "Closing Stock Qty", "Retail Price (MMK)", "Wholesale Price (MMK)", "Status"], [12, 16], [null, 15]],
    ["Accessories", ["Pur no", "Remark", "Pur Date", "Category", "S/N", "Model No", "Warranty", "Brand", "Model", "Specs", "Status", "Qty", "Retail\nPrice", "Wholesale price", "Stock\nstatus"], [10, 14], [null, null]],
    ["PC Parts", ["Pur no", "Remark", "Pur Date", "SN", "Pur No of PC Set up", "MN", "Category", "Brand", "Description", "Specifications", "Status", "Qty", "Retail\nPrice", "Discount Price", "Stock\nstatus"], [10, 14], [null, null]],
  ] as const)("writes both statuses and supported optional prices to %s", (sheet, headers, [codeColumn, statusColumn], [b2bColumn, wholesaleColumn]) => {
    const input = {
      sheet, name: "Test model", brand: "Acer", category: "Laptop", price: 900000, stockQuantity: 1,
      laptopUnit: { code: "TEST1", serialNumber: "TESTSN1" },
    };
    const values = [[...headers]];
    const sheetFields = productInputSchema.shape.sheetFields.parse({
      statusCode: " P ",
      stockStatus: " Yangon APD ",
      ...(b2bColumn !== null ? { b2bPrice: 750000 } : {}),
      ...(wholesaleColumn !== null ? { wholesalePrice: 800000 } : {}),
    });
    const { cells } = buildSheetProductRow(values, { ...input, sheetFields });
    expect(cells[codeColumn]).toBe("P");
    expect(cells[statusColumn]).toBe("Yangon APD");
    if (b2bColumn !== null) expect(cells[b2bColumn]).toBe(750000);
    if (wholesaleColumn !== null) expect(cells[wholesaleColumn]).toBe(800000);

    const blank = buildSheetProductRow(values, { ...input, sheetFields: { statusCode: "", stockStatus: "" } }).cells;
    for (const column of [codeColumn, statusColumn, b2bColumn, wholesaleColumn]) {
      if (column !== null) expect(blank[column] ?? null).toBe(sheet === "Laptops" && column === codeColumn ? "P" : null);
    }
  });

  it("requires a single word for the first status but accepts a phrase for the second", () => {
    const fields = productInputSchema.shape.sheetFields;
    expect(fields.safeParse({ statusCode: "N P" }).success).toBe(false);
    expect(fields.safeParse({ statusCode: "N", stockStatus: "Yangon APD" }).success).toBe(true);
    expect(fields.safeParse({}).success).toBe(true);
  });

  it("writes a laptop row the sync reads back as the same product", () => {
    const { rowNumber, product } = addAndParse({
      sheet: "Laptops",
      name: "Modern A15",
      brand: "MSI",
      category: "Laptop",
      price: 1990000,
      stockQuantity: 25,
      fullSpecs: { processor: "AMD Ryzen 5", ram: "8GB", storage: "512GB SSD", warranty: "1 year" },
    });

    expect(rowNumber).toBe(3);
    expect(product).toMatchObject({
      name: "Modern A15",
      brand: "MSI",
      type: "laptop",
      price: 1990000,
      stockQuantity: 25,
      stock: "In Stock",
      sourceRows: [3],
    });
    expect(product?.fullSpecs).toMatchObject({
      processor: "AMD Ryzen 5",
      ram: "8GB RAM",
      storage: "512GB SSD",
      warranty: "1 year",
    });
  });

  it("writes accessories and PC parts into their own columns", () => {
    const accessory = addAndParse({
      sheet: "Accessories", name: "G102", brand: "Logitech", category: "Mouse", price: 45000, stockQuantity: 2,
    });
    expect(accessory.product).toMatchObject({ name: "G102", category: "Mouse", price: 45000, stockQuantity: 2 });

    const part = addAndParse({
      sheet: "PC Parts", name: "Kingston 16GB DDR4", brand: "Kingston", category: "RAM", price: 0, stockQuantity: 0,
    });
    expect(part.product).toMatchObject({
      name: "Kingston 16GB DDR4", category: "RAM", price: 0, stock: "Out of Stock",
    });
  });

  it("merges into the existing product when the sheet already has it", () => {
    const { product } = addAndParse({
      sheet: "Accessories", name: "M90", brand: "Logitech", category: "Mouse", price: 20000, stockQuantity: 1,
    });
    // appendSheetProduct refuses this: more than one row means "already there".
    expect(product?.sourceRows).toEqual([2, 3]);
  });

  it("never writes empty cells, so formulas in other columns are untouched", () => {
    const { cells } = addAndParse({
      sheet: "Laptops", name: "X1", brand: "Lenovo", category: "Laptop", price: 0, stockQuantity: 1,
    });
    expect(cells.filter((cell) => cell === "")).toEqual([]);
    expect(cells[17] ?? null).toBeNull();
  });
});

describe("specsToSheetDetail", () => {
  it("keeps an existing detail text as it is", () => {
    expect(specsToSheetDetail({}, { detail: "• Intel Core i7 • 16GB" })).toBe("• Intel Core i7 • 16GB");
  });

  it("labels values and leaves out website-only fields", () => {
    expect(
      specsToSheetDetail(
        { cpu: "Intel Core i5" },
        { processor: "Intel Core i5", display: "14-inch FHD", color: "Black", gallery: [], warranty: "1 year" }
      )
    ).toBe("• Intel Core i5 • 14-inch FHD • Color: Black");
  });
});
