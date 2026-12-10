import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { getProductForViewer, getProductsForViewer } from "../app/lib/backend";
import type { CurrentUser } from "../app/lib/supabase";

vi.hoisted(() => {
  vi.stubEnv("SUPABASE_URL", "https://store.example.test");
  vi.stubEnv("SUPABASE_ANON_KEY", "test-public");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service");
});

const staff: CurrentUser = {
  id: "test-staff",
  email: "staff@example.test",
  role: "staff",
  accessToken: "test-session",
  profile: {
    id: "test-staff",
    email: "staff@example.test",
    full_name: null,
    role: "staff",
    wholesale_status: "not_applied",
    price_list_id: null,
    phone: null,
  },
};

function inventory(type = "laptop") {
  const row = {
    id: 50,
    name: "Test model",
    brand: "Test",
    category: type === "laptop" ? "Laptop" : "GPU",
    type,
    source_sheet: type === "laptop" ? "Laptops" : "PC Parts",
    image: "/products/production-placeholder.svg",
    stock: "Out of Stock",
    stock_quantity: 0,
    price: 100000,
    specs: {},
    full_specs: {} as { comingSoon?: boolean; imageSheetGallery?: { url: string; label: string }[] },
  };
  const fetchProducts = vi.fn(async (url: string) => {
    const filters = new URL(url).searchParams;
    const status = filters.get("stock");
    const hidden = filters.has("and") && row.stock !== "In Stock" && !row.full_specs.comingSoon;
    return Response.json(!hidden && (!status || status === `eq.${row.stock}`) ? [row] : []);
  });
  vi.stubGlobal("fetch", fetchProducts);
  return { row, fetchProducts };
}

afterEach(() => vi.unstubAllGlobals());
afterAll(() => vi.unstubAllEnvs());

describe("storefront stock visibility", () => {
  it("hides a laptop until the sheet sync returns it to stock", async () => {
    const { row, fetchProducts } = inventory();
    expect(await getProductsForViewer(null)).toEqual([]);
    expect(new URL(fetchProducts.mock.calls[0][0]).searchParams.get("and")).toBe("(or(stock.eq.In Stock,full_specs->>comingSoon.eq.true))");
    expect(await getProductForViewer(null, row.id)).toBeNull();
    row.stock = "In Stock";
    row.stock_quantity = 1;
    expect(await getProductsForViewer(null)).toMatchObject([{ id: row.id, stock: "In Stock" }]);
  });

  it("publishes a Coming Soon listing and detail without adding it to in-stock results", async () => {
    const { row } = inventory();
    row.full_specs.comingSoon = true;
    const photo = { url: "https://example.test/front.webp", label: "Front view" };
    row.full_specs.imageSheetGallery = [photo];
    expect(await getProductsForViewer(null)).toMatchObject([{ id: row.id, stock: "Out of Stock", image: photo.url }]);
    expect(await getProductForViewer(null, row.id)).toMatchObject({
      product: { id: row.id, image: photo.url, fullSpecs: { comingSoon: true, gallery: [photo] } },
    });
    expect(await getProductsForViewer(null, { stock: "In Stock" })).toEqual([]);

    const admin: CurrentUser = { ...staff, role: "admin", profile: { ...staff.profile!, role: "admin" } };
    expect(await getProductsForViewer(admin, {}, true)).toMatchObject([{ id: row.id, image: photo.url, stockQuantity: 0 }]);
    expect(await getProductForViewer(admin, row.id)).toMatchObject({
      product: { id: row.id, image: photo.url, fullSpecs: { gallery: [photo] } },
    });
    expect(await getProductsForViewer(admin, { includeUnavailable: true })).toMatchObject([{
      image: row.image,
      fullSpecs: { imageSheetGallery: [photo] },
    }]);
  });

  it("requires back-office access and an explicit inventory request for unavailable laptops", async () => {
    const { row } = inventory();
    expect(await getProductsForViewer(staff)).toEqual([]);
    expect(await getProductsForViewer(null, { includeUnavailable: true })).toEqual([]);
    expect(await getProductsForViewer(null, { includeUnavailable: true, stock: "Out of Stock" })).toEqual([]);
    expect(await getProductsForViewer(staff, { includeUnavailable: true })).toMatchObject([{ id: row.id, stock: "Out of Stock" }]);
  });

  it("shows available and upcoming accessories or PC parts publicly and keeps other rows in admin", async () => {
    const { row } = inventory("accessory");
    for (const sheet of ["Accessories", "PC Parts"]) {
      row.source_sheet = sheet;
      row.stock = "Out of Stock";
      row.full_specs.comingSoon = false;
      expect(await getProductsForViewer(null, { sourceSheet: sheet })).toEqual([]);
      expect(await getProductForViewer(null, row.id)).toBeNull();
      expect(await getProductsForViewer(staff, { sourceSheet: sheet, includeUnavailable: true })).toHaveLength(1);
      row.full_specs.comingSoon = true;
      const photo = { url: "https://example.test/part.webp", label: "Front view" };
      row.full_specs.imageSheetGallery = [photo];
      expect(await getProductForViewer(null, row.id)).toMatchObject({
        product: { image: photo.url, fullSpecs: { comingSoon: true, gallery: [photo] } },
      });
      row.stock = "In Stock";
      row.full_specs.comingSoon = false;
      expect(await getProductsForViewer(null, { sourceSheet: sheet })).toMatchObject([{ id: row.id, stock: "In Stock" }]);
    }
  });
});
