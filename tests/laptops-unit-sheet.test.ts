import { describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { allocatedSheetRows, buildSheetProductRow, decrementSheetQuantities, incrementSheetQuantities, parseProductionSheets, planSheetRestock, planSheetQuantitySet, type ProductionSheetsValues } from "../app/lib/google-sheets";
import { priceLine } from "../app/lib/pricing";

function workbook(): ProductionSheetsValues {
  return {
    Laptops: [
      ["Remark", "Code", "SN", "Model No.", "Warranty", "Grade", "Brand", "Model", "Specs ( Details )", "In-Stock\nStatus", "QTY", "Retail\nPrice", "B2B Price update", "Wholesale & SI Price update", "Status"],
      ["MOCK DATA - prices in MMK", "JET436", "1YF5KL11", "ANV15-51", "1 year", "Brand New", "Acer", "Nitro V 15", "Core i5-13420H / 16GB / 512GB SSD / RTX 4050 / 15.6 FHD 144Hz", "Y", 0, 3500000, 3400000, 3300000, "BKK"],
      ["MOCK DATA - prices in MMK", "JET437", "another-serial", "ANV15-52", "1 year", "Used - Grade A", "Acer", "Nitro V 15", "Core i5-13420H / 16GB / 512GB SSD / RTX 4050 / 15.6 FHD 144Hz", "N", 1, 3000000, 2900000, 2800000, "BKK"],
    ],
    Accessories: [["Pur no", "Category", "Brand", "Model No", "Model", "Specs", "Warranty", "ClosingQty", "Retail Price MMK"]],
    "PC Parts": [["Pur no", "Category", "Brand", "Description", "ClosingQty", "Retail Price MMK"]],
  };
}

describe("the Laptops tab's individual units", () => {
  it("reads the grade from the older Classification column", () => {
    const values = workbook();
    values.Laptops[0][5] = "Classicification";
    values.Laptops[1][5] = "Brand New (Clearnace Sales)";
    values.Laptops[1][10] = 1;
    expect(parseProductionSheets(values).products.find(p => p.fullSpecs.modelNumber === "ANV15-51")?.fullSpecs.condition)
      .toBe("Brand New (Clearnace Sales)");
  });


  it("only requests the New & Clearance laptop tab and keeps historical Used Laptop allocations out of stock writes", async () => {
    const values = workbook();
    values.Laptops[1][10] = 1;
    const pool = parseProductionSheets(values).products.find(p => p.fullSpecs.modelNumber === "ANV15-51")!;

    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    vi.stubEnv("GOOGLE_SHEETS_CLIENT_EMAIL", "test@example.invalid");
    vi.stubEnv("GOOGLE_SHEETS_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const write = vi.fn();
    const titles = { Laptops: "New & Clearance Laptops", Accessories: "Accessories", "PC Parts": "PC Components" };
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      const address = String(url);
      if (address.includes("oauth2.googleapis.com")) return Response.json({ access_token: "test-token" });
      if (address.includes("fields=sheets.properties")) return Response.json({
        sheets: [...Object.values(titles), "Used Laptop"].map(title => ({ properties: { title } })),
      });
      if (address.includes("values:batchGet")) {
        expect(new URL(address).searchParams.getAll("ranges")).toEqual(
          Object.values(titles).map(title => `'${title}'!A:BZ`),
        );
        return Response.json({ valueRanges: Object.entries(titles).map(([tab, title]) => ({
          range: `'${title}'!A1:Z99`, values: values[tab as keyof typeof titles],
        })) });
      }
      if (address.includes("values:batchUpdate")) {
        write(JSON.parse(String(init?.body)).data);
        return Response.json({});
      }
      throw new Error("Unexpected test request");
    }));
    try {
      await decrementSheetQuantities([{ sourceKey: pool.sourceKey, quantity: 1, units: pool.sheetUnits }]);
      expect(write).toHaveBeenLastCalledWith([
        { range: "'New & Clearance Laptops'!K2", values: [[0]] },
        { range: "'New & Clearance Laptops'!J2", values: [["N"]] },
      ]);
      write.mockClear();
      const retiredUnit = { tab: "Used Laptop" as const, row: 2, quantity: 0, key: "used-key", code: "U1", serialNumber: "U-SN" };
      expect(await incrementSheetQuantities([{ sourceKey: pool.sourceKey, quantity: 1, units: [retiredUnit] }]))
        .toMatchObject([{ cells: [], shortfall: 1 }]);
      expect(write).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("lists only quantity-one UP units as coming soon, and still prefers an available unit", () => {
    const values = workbook();
    const first = values.Laptops[1];
    const next = values.Laptops[2];
    next[9] = "A";
    first[9] = "P";
    first[10] = 1;
    expect(parseProductionSheets(values).products.every(product => !product.fullSpecs.comingSoon)).toBe(true);
    first[9] = " up ";
    first[10] = 0;
    expect(parseProductionSheets(values).products.every(product => !product.fullSpecs.comingSoon)).toBe(true);
    first[10] = 1;
    const [upcoming] = parseProductionSheets(values).products.filter(product => product.fullSpecs.comingSoon);
    expect(upcoming).toMatchObject({ stock: "Out of Stock", stockQuantity: 0, sheetUnits: [{ quantity: 0 }] });

    next[3] = first[3];
    next[5] = first[5];
    next[9] = "Y";
    const [pooled] = parseProductionSheets(values).products;
    expect(pooled).toMatchObject({ stock: "In Stock", stockQuantity: 1, price: next[11], fullSpecs: { comingSoon: true } });

    first[9] = "N";
    const [onlyInStock] = parseProductionSheets(values).products;
    expect(onlyInStock.fullSpecs.comingSoon).toBeUndefined();
  });

  it("keeps Brand New, in-stock Clearance, and Clearance preorder prices and units separate", () => {
    const values = workbook();
    const regular = values.Laptops[1];
    regular[10] = 1;
    const originalKey = parseProductionSheets(values).products.find(product => product.fullSpecs.modelNumber === regular[3])?.sourceKey;
    const clearance = [...regular];
    clearance[1] = "CLEARANCE-1"; clearance[2] = "CLEARANCE-SN";
    clearance[5] = "Brand New (Clearnace Sales)"; clearance[11] = 3_200_000;
    const preorder = [...clearance];
    preorder[1] = "PREORDER-1"; preorder[2] = "PREORDER-SN";
    preorder[5] = "BrandNew Clearance Sale"; preorder[9] = "UP"; preorder[11] = 3_000_000;
    values.Laptops.push(clearance, preorder);
    const offers = parseProductionSheets(values).products.filter(product => product.fullSpecs.modelNumber === regular[3]);
    expect(offers).toHaveLength(3);
    expect(new Set(offers.map(({ sourceKey }) => sourceKey)).size).toBe(3);
    expect(offers.find(offer => offer.fullSpecs.condition === "Brand New")?.sourceKey).toBe(originalKey);
    values.Laptops = [values.Laptops[0], ...values.Laptops.slice(1).reverse()];
    const reordered = parseProductionSheets(values).products.filter(product => product.fullSpecs.modelNumber === regular[3]);
    expect(reordered.map(offer => offer.sourceKey)).toEqual(offers.map(offer => offer.sourceKey));
    preorder[9] = "P";
    const disabled = parseProductionSheets(values).products.find(product => product.price === 3_000_000);
    expect(disabled).toMatchObject({ sourceKey: offers.find(product => product.price === 3_000_000)?.sourceKey, stockQuantity: 0 });
    expect(disabled?.fullSpecs.comingSoon).toBeUndefined();
    expect(offers).toEqual(expect.arrayContaining([
      expect.objectContaining({ price: 3_500_000, stockQuantity: 1, sheetUnits: [expect.objectContaining({ serialNumber: "1YF5KL11" })] }),
      expect.objectContaining({ price: 3_200_000, stockQuantity: 1, sheetUnits: [expect.objectContaining({ serialNumber: "CLEARANCE-SN" })] }),
      expect.objectContaining({ price: 3_000_000, stockQuantity: 0, fullSpecs: expect.objectContaining({ comingSoon: true }) }),
    ]));
  });

  it("clears Coming Soon on a P row without a model number or serial while keeping its product key", () => {
    const values = workbook();
    const arrival = values.Laptops[1];
    arrival[2] = "";
    arrival[3] = "";
    arrival[9] = "UP";
    arrival[10] = 1;
    const upcoming = parseProductionSheets(values).products.find(product => product.sourceRows.includes(2));
    expect(upcoming?.fullSpecs.comingSoon).toBe(true);

    arrival[9] = "P";
    const disabled = parseProductionSheets(values).products.find(product => product.sourceRows.includes(2));
    expect(disabled).toMatchObject({ sourceKey: upcoming?.sourceKey, stockQuantity: 0, sheetUnits: [] });
    expect(disabled?.fullSpecs.comingSoon).toBeUndefined();
  });

  it("imports Status separately from In-Stock Status and retains each pooled row's delivery origin", () => {
    const values = workbook();
    values.Laptops[1][10] = 1;
    const duplicate = [...values.Laptops[1]];
    duplicate[1] = "ANOTHER-CODE"; duplicate[2] = "ANOTHER-SN"; duplicate[14] = "YGN APD";
    values.Laptops.push(duplicate);
    const pool = parseProductionSheets(values).products.find(p => p.sourceRows.includes(2))!;
    expect(pool.fullSpecs.deliveryStockLocations).toEqual([{ status: "BKK", quantity: 1 }, { status: "YGN APD", quantity: 1 }]);
  });

  it("writes exactly the reserved serial cells for one or two units, including after rows move", async () => {
    const values = workbook();
    values.Laptops[1][10] = 1;
    const duplicate = [...values.Laptops[1]]; duplicate[1] = "JET438"; duplicate[2] = "other-sn";
    values.Laptops.push(duplicate);
    const pool = parseProductionSheets(values).products.find(p => p.sourceRows.includes(2))!;
    const writes: { range: string; values: (number | string)[][] }[][] = [];
    const stockCells = (row: number, quantity: 0 | 1) => [
      { range: `'New & Clearance Laptops'!K${row}`, values: [[quantity]] },
      { range: `'New & Clearance Laptops'!J${row}`, values: [[quantity === 1 ? "Y" : "N"]] },
    ];
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    vi.stubEnv("GOOGLE_SHEETS_CLIENT_EMAIL", "test@example.invalid");
    vi.stubEnv("GOOGLE_SHEETS_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      const address = String(url);
      if (address.includes("oauth2.googleapis.com")) return Response.json({ access_token: "test-token" });
      if (address.includes("fields=sheets.properties")) return Response.json({ sheets: Object.keys(values).map(sheet => ({ properties: { title: sheet === "Laptops" ? "New & Clearance Laptops" : sheet } })) });
      if (address.includes("values:batchGet")) return Response.json({ valueRanges: Object.entries(values).map(([sheet, rows]) => ({ range: `'${sheet === "Laptops" ? "New & Clearance Laptops" : sheet}'!A1:Z99`, values: rows })) });
      if (address.includes("values:batchUpdate")) {
        writes.push(JSON.parse(String(init?.body)).data);
        return Response.json({});
      }
      throw new Error("Unexpected test request");
    }));
    try {
      await decrementSheetQuantities([{ sourceKey: pool.sourceKey, quantity: 1, units: [pool.sheetUnits![1]] }]);
      expect(writes.pop()).toEqual(stockCells(4, 0));
      await decrementSheetQuantities([{ sourceKey: pool.sourceKey, quantity: 2, units: pool.sheetUnits }]);
      expect(writes.pop()).toEqual([...stockCells(2, 0), ...stockCells(4, 0)]);
      values.Laptops = [values.Laptops[0], duplicate, values.Laptops[2], values.Laptops[1]];
      await decrementSheetQuantities([{ sourceKey: pool.sourceKey, quantity: 1, units: [pool.sheetUnits![1]] }]);
      expect(writes.pop()).toEqual(stockCells(2, 0));
      values.Laptops[1][10] = 0;
      await incrementSheetQuantities([{ sourceKey: pool.sourceKey, quantity: 1, units: [pool.sheetUnits![1]] }]);
      expect(writes.pop()).toEqual(stockCells(2, 1));
    } finally {
      vi.unstubAllGlobals(); vi.unstubAllEnvs();
    }
  });

  it("pools matching laptops into total stock and resolves reserved serials after rows move", () => {
    const values = workbook();
    values.Laptops[1][10] = 1;
    const second = [...values.Laptops[1]];
    second[1] = "JET438"; second[2] = "different-serial";
    values.Laptops.push(second);
    const product = parseProductionSheets(values).products.find(p => p.sourceRows.includes(2))!;
    expect(product.stockQuantity).toBe(2);
    expect(product.sourceRows).toEqual([2, 4]);
    expect(product.sheetUnits?.map(unit => unit.serialNumber)).toEqual(["1YF5KL11", "different-serial"]);
    const reserved = [product.sheetUnits![1]];
    values.Laptops = [values.Laptops[0], second, values.Laptops[2], values.Laptops[1]];
    const moved = parseProductionSheets(values).products.find(p => p.sourceKey === product.sourceKey)!;
    expect(allocatedSheetRows(moved, reserved, 1)).toEqual([{ row: 2, quantity: 1 }]);
    expect(allocatedSheetRows(moved, product.sheetUnits!, 2)).toHaveLength(2);
    expect(() => allocatedSheetRows(moved, [reserved[0], reserved[0]], 2)).toThrow("distinct laptop serial");
    expect(() => allocatedSheetRows(moved, [], 1)).toThrow("reserve one distinct");
    expect(planSheetQuantitySet([{ row: 2, quantity: 0 }, { row: 4, quantity: 0 }], 2, true).cells).toEqual([{ row: 2, from: 0, to: 1 }, { row: 4, from: 0, to: 1 }]);
    expect(() => planSheetQuantitySet([{ row: 2, quantity: 0 }], 2, true)).toThrow("Code/SN");
  });

  it("keeps models with the same name and different model numbers separate", () => {
    const result = parseProductionSheets(workbook());
    expect(result.quantityColumns.Laptops).toBe(10);
    expect(result.products).toHaveLength(2);
    const first = result.products.find(p => p.rowNumber === 2)!;
    const second = result.products.find(p => p.rowNumber === 3)!;
    expect(first.sourceKey).not.toBe(second.sourceKey);
    expect(first).toMatchObject({ unitInventory: true, stockQuantity: 0, stock: "Out of Stock", price: 3500000, sheetWholesale: { unitPrice: 3300000, minQuantity: 1 }, sourceRows: [2] });
    expect(second).toMatchObject({ stockQuantity: 0, stock: "Out of Stock", price: 3000000, sheetWholesale: { unitPrice: 2800000, minQuantity: 1 }, sourceRows: [3] });
    expect(first.fullSpecs).toMatchObject({ processor: "Core i5-13420H", ram: "16GB", storage: "512GB SSD", graphics: "RTX 4050", display: "15.6 FHD 144Hz", warranty: "1 year", condition: "Brand New" });
    expect(second.fullSpecs.condition).toBe("Used - Grade A");
    const tier = { id: "sheet", price_list_id: "wholesale", product_id: 1, min_quantity: first.sheetWholesale!.minQuantity, unit_price: first.sheetWholesale!.unitPrice, is_active: true, effective_from: null, effective_to: null };
    expect(priceLine({ retailPrice: first.price, quantity: 1, tiers: [] }).unitPrice).toBe(3500000);
    expect(priceLine({ retailPrice: first.price, quantity: 1, tiers: [tier] }).unitPrice).toBe(3300000);
  });

  it("keeps unit keys stable when rows move, models or prices change", () => {
    const values = workbook();
    const unitKeys = () => parseProductionSheets(values).products.flatMap(p => (p.sheetUnits ?? []).map(unit => unit.key)).sort();
    const before = unitKeys();
    values.Laptops[1][7] = "Renamed model";
    values.Laptops[1][11] = 3600000;
    values.Laptops = [values.Laptops[0], values.Laptops[2], values.Laptops[1]];
    expect(unitKeys()).toEqual(before);
  });

  it.each([2, -1, 0.5, "", "invalid"])("rejects non-binary QTY %s", quantity => {
    const values = workbook(); values.Laptops[1][10] = quantity;
    expect(() => parseProductionSheets(values)).toThrow("QTY must be 0");
  });

  it("rejects duplicate units and missing identifiers", () => {
    const values = workbook(); values.Laptops.push([...values.Laptops[1]]);
    expect(() => parseProductionSheets(values)).toThrow("duplicate Code and SN");
    values.Laptops.pop(); values.Laptops[1][2] = "";
    expect(() => parseProductionSheets(values)).toThrow("Code and SN are required");
  });

  it("never substitutes B2B or wholesale for missing retail and clears invalid wholesale", () => {
    const values = workbook(); values.Laptops[1][11] = ""; values.Laptops[2][13] = 4000000;
    const result = parseProductionSheets(values).products;
    expect(result.find(p => p.rowNumber === 2)).toMatchObject({ price: 0, sheetWholesale: null });
    expect(result.find(p => p.rowNumber === 3)).toMatchObject({ price: 3000000, sheetWholesale: null });
  });

  it("restores at most one unit and reports already available units as unrestored", () => {
    expect(planSheetRestock([{ row: 2, quantity: 0 }], 1, [], true)).toEqual({ cells: [{ row: 2, from: 0, to: 1 }], unrestored: 0 });
    expect(planSheetRestock([{ row: 2, quantity: 1 }], 1, [], true)).toEqual({ cells: [], unrestored: 1 });
    expect(planSheetRestock([{ row: 2, quantity: 0 }], 2, [], true)).toEqual({ cells: [{ row: 2, from: 0, to: 1 }], unrestored: 1 });
  });

  it("requires an identity and binary stock when the admin adds a laptop", () => {
    const input = { sheet: "Laptops" as const, name: "Laptop", brand: "Acer", category: "Laptop", price: 2000000, stockQuantity: 1 };
    expect(() => buildSheetProductRow(workbook().Laptops, input)).toThrow("Code and serialNumber");
    expect(() => buildSheetProductRow(workbook().Laptops, { ...input, stockQuantity: 2 })).toThrow("QTY must be 0");
    const { cells } = buildSheetProductRow(workbook().Laptops, { ...input, fullSpecs: { code: "NEW1", serialNumber: "SN1" } });
    expect(cells[1]).toBe("NEW1"); expect(cells[2]).toBe("SN1"); expect(cells[9]).toBe("Y"); expect(cells[10]).toBe(1); expect(cells[11]).toBe(2000000);
  });
});
