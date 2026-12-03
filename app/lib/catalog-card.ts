import { createHash } from "node:crypto";
import type { Product } from "../data/products";
import { productListingKey } from "./product-variants";

type CatalogProduct = Product & { customerPrice?: number };

function catalogStockLocations(locations: Product["fullSpecs"]["deliveryStockLocations"]) {
  if (!Array.isArray(locations) || !locations.length) return undefined;
  const unique = new Map<string, NonNullable<typeof locations>[number]>();
  for (const location of locations) {
    if (typeof location?.status !== "string") continue;
    const { status } = location;
    const quantity = Math.max(0, Number(location.quantity) || 0);
    const key = status.trim().toLowerCase();
    const existing = unique.get(key);
    if (existing) existing.quantity += quantity;
    else unique.set(key, { status, quantity });
  }
  return [...unique.values()];
}

/** Keep the fields read by the cards, filters, search, and delivery estimate. */
export function catalogCard(product: CatalogProduct): CatalogProduct {
  const { id, name, type, sourceSheet, category, brand, price, customerPrice, image, stock, specs, fullSpecs } = product;
  return {
    id, name, type, sourceSheet, category, brand, price, customerPrice, image, stock,
    listingKey: createHash("sha256").update(productListingKey(product)).digest("base64url").slice(0, 22),
    specs: { cpu: specs.cpu, ram: specs.ram, storage: specs.storage },
    fullSpecs: {
      modelNumber: fullSpecs.modelNumber,
      condition: fullSpecs.condition,
      comingSoon: fullSpecs.comingSoon,
      deliveryStockLocations: catalogStockLocations(fullSpecs.deliveryStockLocations),
      promotion: fullSpecs.promotion,
      variant: fullSpecs.variant,
    },
  };
}
