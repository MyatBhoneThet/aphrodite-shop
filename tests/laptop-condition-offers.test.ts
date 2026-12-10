import { describe, expect, it } from "vitest";
import type { Product } from "../app/data/products";
import { groupProductVariants } from "../app/lib/product-variants";
import { laptopConditionOffers } from "../app/lib/laptop-offers";

function laptop(id: number, grade: string, price: number, overrides: Partial<Product> = {}): Product {
  return {
    id, name: "VICTUS", type: "laptop", sourceSheet: "Laptops", category: "Laptop", brand: "HP",
    price, image: "/products/production-placeholder.svg", stock: "In Stock",
    specs: {},
    fullSpecs: { modelNumber: "15-FB3086AX", condition: grade, warranty: "1 Year" },
    ...overrides,
  };
}

describe("laptop condition offers", () => {
  it("shows each selectable grade with its own price on a shared laptop card", () => {
    const regular = laptop(1, "Brand New", 5_000_000);
    const clearance = laptop(2, "Brand New (Clearnace Sales)", 4_900_000);
    const unavailable = laptop(3, "Brand New (Clearance Sales B)", 4_000_000, {
      stock: "Out of Stock",
      fullSpecs: { ...clearance.fullSpecs, condition: "Brand New (Clearance Sales B)", comingSoon: true },
    });
    expect(groupProductVariants([regular, clearance, unavailable])).toMatchObject([{
      product: { id: 2 },
      gradePrices: [
        { grade: "brand-new", price: 5_000_000 },
        { grade: "new-clearance", price: 4_900_000 },
      ],
    }]);
  });


  it("shows in-stock grades and hides a lower-priced preorder", () => {
    const current = laptop(1, "BrandNew", 5_000_000);
    const clearance = laptop(2, "Brand New (Clearnace Sales)", 4_900_000);
    const preorder = laptop(3, "Brand New (Clearance Sales)", 4_600_000, {
      stock: "Out of Stock", fullSpecs: { ...clearance.fullSpecs, comingSoon: true },
    });
    const sold = { ...clearance, id: 4, price: 4_200_000, stock: "Out of Stock" as const };
    const usedSheet = { ...clearance, id: 5, sourceSheet: "Used Laptop" };
    const otherModel = { ...clearance, id: 6, fullSpecs: { ...clearance.fullSpecs, modelNumber: "15-FB3086AX2" } };
    const duplicate = { ...clearance, id: 7 };
    const differentBrand = { ...clearance, id: 8, brand: "Dell" };

    expect(laptopConditionOffers(current, [sold, usedSheet, otherModel, differentBrand, clearance, duplicate, preorder]))
      .toMatchObject([
        { id: 1, grade: "brand-new", price: 5_000_000 },
        { id: 2, grade: "new-clearance", price: 4_900_000 },
      ]);
    expect(laptopConditionOffers(duplicate, [current, clearance])[1].id).toBe(7);
    expect(laptopConditionOffers(preorder, [current, clearance])).toEqual([]);
  });

  it("compares only the same brand and model, and shows both grades even at the same price", () => {
    const current = laptop(1, "Brand New", 5_000_000);
    const clearance = laptop(2, "Brand New (Clearance Sales B)", 5_000_000, {
      brand: " hp ", fullSpecs: { modelNumber: "15-fb3086ax ", condition: "Brand New (Clearance Sales B)" },
    });
    expect(laptopConditionOffers(current, [clearance]).map(({ grade }) => grade)).toEqual(["brand-new", "clearance-b"]);
    expect(laptopConditionOffers(current, [{ ...clearance, brand: "Acer" }])).toEqual([]);
    expect(laptopConditionOffers(current, [{ ...clearance, name: "Different laptop" }])).toEqual([]);
    expect(laptopConditionOffers(current, [{ ...clearance, name: "ViC-tus" }])).toHaveLength(2);
  });
});
