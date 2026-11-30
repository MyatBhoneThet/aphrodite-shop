import { describe, expect, it } from "vitest";
import type { Product } from "../app/data/products";
import { recommendLaptops, type QuizAnswers } from "../app/lib/laptop-quiz";
import {
  groupProductVariants,
  isSameVariantGroup,
  productVariant,
  variantOptions,
} from "../app/lib/product-variants";

const GROUP = "0123456789abcdef";

function laptop(
  id: number,
  overrides: Partial<Product> = {},
  variant?: { label: string; group?: string }
): Product {
  return {
    id,
    name: variant ? `Dell Latitude 3420 (${variant.label})` : `Laptop ${id}`,
    type: "laptop",
    sourceSheet: "Laptops",
    category: "Laptop",
    brand: "Dell",
    price: 3_750_660,
    image: "/products/production-placeholder.svg",
    stock: "In Stock",
    specs: { cpu: "Intel Core i7 11th Gen", ram: "16 GB RAM", storage: variant?.label ?? "256 GB SSD" },
    fullSpecs: variant
      ? { variant: { group: variant.group ?? GROUP, model: "Dell Latitude 3420", label: variant.label } }
      : {},
    ...overrides,
  };
}

describe("grouping versions of one model", () => {
  it("shows duplicate serial units once and links to an available unit", () => {
    const sold = laptop(10, { name: "Dell Latitude 3420", stock: "Out of Stock", stockQuantity: 0 });
    const available = laptop(11, { name: "Dell Latitude 3420", stockQuantity: 1, price: 3_800_000 });
    const groups = groupProductVariants([sold, available]);
    expect(groups).toHaveLength(1);
    expect(groups[0].product.id).toBe(11);
    expect(groups[0].options).toEqual([]);
    expect(sold.stockQuantity).toBe(0);
    expect(available.stockQuantity).toBe(1);
  });

  it("groups duplicates across photos, serial numbers and specification property order", () => {
    const a = laptop(1, { name: "Latitude", fullSpecs: { condition: "Brand New", serialNumber: "serial-a", gallery: [{ url: "/a.jpg" }] } });
    const b = laptop(2, { name: " latitude ", brand: "DELL", image: "/b.jpg", specs: { storage: "256 GB SSD", ram: "16 GB RAM", cpu: "Intel Core i7 11th Gen" }, fullSpecs: { gallery: [{ url: "/b.jpg" }], serialNumber: "serial-b", condition: "brand new" } });
    expect(groupProductVariants([a, b])).toHaveLength(1);
  });

  it("shows different specifications, condition and warranty as selectable variants", () => {
    const a = laptop(1, { name: "Latitude", fullSpecs: { condition: "New", warranty: "1 year" } });
    const ram = { ...a, id: 2, specs: { ...a.specs, ram: "32 GB RAM" } };
    const used = { ...a, id: 3, fullSpecs: { ...a.fullSpecs, condition: "Used" } };
    const warranty = { ...a, id: 4, fullSpecs: { ...a.fullSpecs, warranty: "2 years" } };
    const [listing] = groupProductVariants([a, ram, used, warranty]);
    expect(listing.model).toBe("Latitude");
    expect(listing.options.map(option => option.id).sort()).toEqual([1, 2, 3, 4]);
  });

  it("offers screen sizes from separate laptops as links to their own product IDs", () => {
    const smaller = laptop(14, { name: "MacBook Air", brand: "Apple", specs: { display: "14-inch FHD" }, price: 1000000 });
    const larger = laptop(16, { name: "MacBook Air", brand: "Apple", specs: { display: '16" FHD' }, price: 1100000 });
    const groups = groupProductVariants([larger, smaller]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      model: "MacBook Air",
      options: [
        { id: 14, label: "14-inch", price: 1000000 },
        { id: 16, label: "16-inch", price: 1100000 },
      ],
    });
  });

  it("uses only screen size when it distinguishes variants with several spec differences", () => {
    const pro = { name: "Laptop Pro", brand: "Example" };
    const lower = laptop(1, { ...pro, specs: { display: "14-inch FHD", cpu: "Ryzen 7 7840HS", ram: "8GB DDR4", storage: "256GB SSD" }, fullSpecs: { warranty: "1 Year" } });
    const upper = laptop(2, { ...pro, specs: { display: "16-inch FHD", cpu: "Ryzen 9 8945HS", ram: "16GB DDR5", storage: "1TB SSD" }, fullSpecs: { warranty: "2 Years" } });
    expect(variantOptions([lower, upper]).map(option => option.label)).toEqual(["14-inch", "16-inch"]);
  });

  it("adds a second difference only to choices with the same primary label", () => {
    const smaller = laptop(1, { specs: { display: "14-inch", ram: "16GB" } });
    const larger = laptop(2, { specs: { display: "16-inch", ram: "16GB" } });
    const largerWithMoreMemory = laptop(3, { specs: { display: "16.0-inch", ram: "32GB" } });
    expect(variantOptions([smaller, larger, largerWithMoreMemory]).map(option => option.label))
      .toEqual(["14-inch", "16-inch · 16 GB", "16-inch · 32 GB"]);
  });

  it("uses short numbered labels when only long raw descriptions differ", () => {
    const detail = "Ryzen 7 5800H - Radeon - 8GB DDR4 - 512GB SSD - 16-inch - 720p HD camera - Windows 11 Home";
    const first = laptop(1, { specs: { detail: detail.repeat(3) } });
    const second = laptop(2, { specs: { detail: detail.replace("720p", "1080p").repeat(3) } });
    expect(variantOptions([first, second]).map(option => option.label)).toEqual(["Option 1", "Option 2"]);
  });

  it("collapses duplicate units despite different stock locations", () => {
    const a = laptop(1, { name: "Latitude", fullSpecs: { deliveryStockLocations: [{ status: "BKK", quantity: 1 }] } });
    const b = laptop(2, { name: "Latitude", fullSpecs: { deliveryStockLocations: [{ status: "YGN APD", quantity: 1 }] } });
    expect(groupProductVariants([a, b])).toMatchObject([{ product: { id: 1 }, options: [] }]);
  });

  it("groups accessories and PC parts only within their own categories and source tabs", () => {
    const accessory = laptop(1, { type: "accessory", sourceSheet: "Accessories", category: "SSD", name: "WD Green", brand: "WD", specs: {}, fullSpecs: {} });
    expect(groupProductVariants([accessory, { ...accessory, id: 2 }, { ...accessory, id: 3, category: "Storage" }, { ...accessory, id: 4, sourceSheet: "PC Parts" }])).toHaveLength(3);
  });

  it("keeps explicit variant groups scoped to their category", () => {
    expect(groupProductVariants([
      laptop(1, { category: "Laptop" }, { label: "256 GB SSD" }),
      laptop(2, { category: "Other" }, { label: "512 GB SSD" }),
    ])).toHaveLength(2);
  });

  it("shows one card for all versions, linking to the first in stock", () => {
    const products = [
      laptop(1),
      laptop(217, {}, { label: "512 GB SSD" }),
      laptop(2),
      laptop(14, { stock: "Out of Stock" }, { label: "256 GB SSD" }),
    ];

    const groups = groupProductVariants(products);

    expect(groups.map((group) => group.product.id)).toEqual([1, 217, 2]);
    expect(groups[1]).toMatchObject({
      model: "Dell Latitude 3420",
      options: [
        { id: 14, label: "256 GB SSD", stock: "Out of Stock" },
        { id: 217, label: "512 GB SSD", stock: "In Stock" },
      ],
    });
    expect(groups[0]).toMatchObject({ model: null, options: [] });
  });

  it("links to the smallest version when both are in stock", () => {
    const groups = groupProductVariants([
      laptop(217, {}, { label: "512 GB SSD" }),
      laptop(14, {}, { label: "256 GB SSD" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].product.id).toBe(14);
  });

  it("shows a lone version as a normal card (e.g. the other one is filtered out)", () => {
    const [group] = groupProductVariants([laptop(217, {}, { label: "512 GB SSD" })]);
    expect(group).toMatchObject({ model: null, options: [] });
  });

  it("sorts sizes by number, not by text", () => {
    const options = variantOptions([
      laptop(3, {}, { label: "1 TB SSD" }),
      laptop(2, {}, { label: "512 GB SSD" }),
      laptop(1, {}, { label: "256 GB SSD" }),
    ]);
    // "1 TB" sorts first by number; labels are compared, not converted to bytes.
    expect(options.map((option) => option.label)).toEqual(["1 TB SSD", "256 GB SSD", "512 GB SSD"]);
  });

  it("ignores version data that is malformed or not from the sync", () => {
    expect(productVariant(laptop(1, {}, { label: "256 GB SSD", group: "not-a-group" }))).toBeNull();
    expect(productVariant(laptop(1))).toBeNull();
    expect(
      isSameVariantGroup(laptop(1, {}, { label: "256 GB SSD" }), laptop(2, {}, { label: "512 GB SSD" }))
    ).toBe(true);
    expect(isSameVariantGroup(laptop(1), laptop(2))).toBe(false);
  });
});

describe("Find My Laptop with versions", () => {
  it("recommends a laptop once, not once per version", () => {
    const answers: QuizAnswers = {
      budgetMin: 3_000_000,
      budgetMax: 4_000_000,
      use: "office",
      screen: "any",
    } as QuizAnswers;

    const result = recommendLaptops(
      [
        laptop(14, {}, { label: "256 GB SSD" }),
        laptop(217, {}, { label: "512 GB SSD" }),
        laptop(1, { brand: "HP", name: "HP ProBook 640 G8" }),
        laptop(2, { brand: "HP", name: "HP EliteBook 830 G7" }),
      ],
      answers
    );

    const dellPicks = result.picks.filter((pick) => pick.product.brand === "Dell");
    expect(dellPicks).toHaveLength(1);
    expect(result.picks).toHaveLength(3);
  });
});
