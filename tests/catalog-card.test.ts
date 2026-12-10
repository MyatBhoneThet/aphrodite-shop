import { describe, expect, it } from "vitest";
import type { Product } from "../app/data/products";
import { catalogCard } from "../app/lib/catalog-card";
import { matchesCatalogSearch } from "../app/lib/catalog";
import { groupProductVariants } from "../app/lib/product-variants";

describe("compact catalogue", () => {
  const laptop: Product = {
    id: 7, name: "Aero X16", type: "laptop", sourceSheet: "Laptops", category: "Laptop",
    brand: "Gigabyte", price: 2_500_000, image: "/products/front.webp", stock: "In Stock",
    specs: { cpu: "AMD Ryzen 7", detail: "Long product description" },
    fullSpecs: {
      modelNumber: "1WH93THC94DH", condition: "Brand New", gallery: [{ url: "/products/front.webp" }],
      deliveryStockLocations: [{ status: "BKK", quantity: 1 }],
    },
    stockQuantity: 8, wholesalePrice: 1,
  };

  it("keeps fields used in product cards and omits full galleries and internal inventory", () => {
    const card = catalogCard(laptop);
    expect(card).toMatchObject({
      image: laptop.image, price: laptop.price, stock: laptop.stock, specs: { cpu: "AMD Ryzen 7" },
      fullSpecs: {
        modelNumber: "1WH93THC94DH", condition: "Brand New",
        deliveryStockLocations: [{ status: "BKK", quantity: 1 }],
      },
    });
    expect(card).not.toHaveProperty("stockQuantity");
    expect(card).not.toHaveProperty("wholesalePrice");
    expect(card.fullSpecs).not.toHaveProperty("gallery");
    expect(card.specs).not.toHaveProperty("detail");
    expect(matchesCatalogSearch(card, "1wh93thc94dh")).toBe(true);
  });

  it("keeps existing catalog grouping and selected product", () => {
    const variant = { ...laptop, id: 8, price: 2_200_000 };
    const unrelated = { ...laptop, id: 9, name: "Aero X14" };
    const products = [laptop, variant, unrelated];
    const ids = (items: Product[]) => groupProductVariants(items).map(group => group.product.id);
    expect(ids(products.map(catalogCard))).toEqual(ids(products));
  });

  it("combines inventory rows from the same delivery origin without mutating the product", () => {
    const locations = [{ status: "BKK", quantity: 1 }, { status: " bkk ", quantity: 1 }, { status: "YGN APD", quantity: 0 }];
    const card = catalogCard({ ...laptop, fullSpecs: { ...laptop.fullSpecs, deliveryStockLocations: locations } });
    expect(card.fullSpecs.deliveryStockLocations).toEqual([{ status: "BKK", quantity: 2 }, { status: "YGN APD", quantity: 0 }]);
    expect(locations[0].quantity).toBe(1);
  });
});
