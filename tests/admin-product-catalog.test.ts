import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProductsPanel from "../app/admin/ProductsPanel";
import { emptyProductForm, switchSheetTab } from "../app/admin/product-form";
import { loadProductCatalog } from "../app/admin/product-catalog";

afterEach(() => vi.unstubAllGlobals());

describe("admin product catalog", () => {
  it("loads past the API's 100-product limit until it reaches the last batch", async () => {
    const products = Array.from({ length: 205 }, (_, index) => ({ id: index + 1 }));
    const fetchPage = vi.fn(async (url: string) => {
      const params = new URL(url, "http://localhost").searchParams;
      const offset = Number(params.get("offset"));
      const limit = Number(params.get("limit"));
      return Response.json({ products: products.slice(offset, offset + limit) });
    });
    vi.stubGlobal("fetch", fetchPage);
    const { signal } = new AbortController();

    expect(await loadProductCatalog(signal)).toEqual(products);
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([
      "/api/products?limit=100&offset=0&view=admin",
      "/api/products?limit=100&offset=100&view=admin",
      "/api/products?limit=100&offset=200&view=admin",
    ]);
  });

  it("reports a later batch failure without returning an incomplete catalog", async () => {
    const fetchPage = vi.fn()
      .mockResolvedValueOnce(Response.json({ products: Array.from({ length: 100 }, (_, id) => ({ id })) }))
      .mockResolvedValueOnce(Response.json({ error: "Could not load products." }, { status: 503 }));
    vi.stubGlobal("fetch", fetchPage);

    await expect(loadProductCatalog(new AbortController().signal)).rejects.toThrow("Could not load products.");
  });
});

describe("admin add product form", () => {
  it.each([
    ["Laptops", "In-Stock Status", "Status", true, true],
    ["Used Laptops", "In-stk", "Status", false, true],
    ["Accessories", "In-Stock Status", "Status", true, true],
    ["PC Parts", "In-Stock Status", "Status", true, true],
  ] as const)("renders the correct fields for %s", (sheet, codeLabel, statusLabel, hasB2B, hasWholesale) => {
    vi.stubGlobal("React", React);
    const html = renderToStaticMarkup(React.createElement(ProductsPanel, {
      catalogVersion: 0,
      productForm: switchSheetTab(emptyProductForm(), sheet),
      setProductForm: vi.fn(),
      isProductFormOpen: true,
      setIsProductFormOpen: vi.fn(),
      isSavingProduct: false,
      onSave: vi.fn(),
      onDelete: vi.fn(),
      search: "",
      setSearch: vi.fn(),
      isAdmin: true,
      isStaff: false,
    }));

    expect(html).toMatch(/<input[^>]*id="product-stock-quantity"[^>]*value="1"/);
    expect(html).toMatch(new RegExp(`>${codeLabel}<input[^>]*name="statusCode"`));
    expect(html).toMatch(new RegExp(`>${statusLabel}<input[^>]*name="stockStatus"`));
    expect(html.includes('name="b2bPrice"')).toBe(hasB2B);
    expect(html.includes('name="sheetWholesalePrice"')).toBe(hasWholesale);
    if (sheet === "Accessories" || sheet === "PC Parts") {
      expect(html).not.toContain('name="code"');
      expect(html).not.toContain('name="serialNumber"');
    } else {
      expect(html).toMatch(/<label[^>]*>Laptop Code<input[^>]*name="code"/);
      expect(html).toMatch(/<label[^>]*>Serial Number \(SN\)<input[^>]*name="serialNumber"/);
    }
  });
});
