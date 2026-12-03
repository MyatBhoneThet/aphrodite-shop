import type { Product } from "../data/products";
import { availableProductGrade, PRODUCT_GRADES, type ProductGrade } from "./product-grades";
import { productVariant } from "./product-variants";
import { effectiveProductPrice } from "./promotions";

export type LaptopOffer = {
  id: number;
  grade: ProductGrade;
  price: number;
  warranty?: string;
  version?: string;
};

export function laptopOfferModel(product: Product) {
  const modelNumber = product.fullSpecs?.modelNumber;
  return product.type === "laptop" && product.sourceSheet === "Laptops"
    && availableProductGrade(product) && typeof modelNumber === "string"
    ? modelNumber.trim() || null
    : null;
}

function modelNameKey(value: string) {
  return value.normalize("NFKC").toUpperCase().replace(/[\p{P}\s]+/gu, "");
}

export function laptopConditionOffers(
  current: Product,
  candidates: Product[],
  getPrice: (product: Product) => number = effectiveProductPrice,
): LaptopOffer[] {
  const model = laptopOfferModel(current)?.toUpperCase();
  if (!model) return [];
  const brand = current.brand.trim().toUpperCase();
  const name = modelNameKey(current.name);
  const unique = new Map<string, LaptopOffer>();

  // Keep the current product's link whenever identical offers were imported from different rows.
  for (const product of [current, ...candidates]) {
    if (product.fullSpecs.archived || product.fullSpecs.deleted || product.fullSpecs.replacementProductId
      || laptopOfferModel(product)?.toUpperCase() !== model || product.brand.trim().toUpperCase() !== brand
      || modelNameKey(product.name) !== name) continue;
    const grade = availableProductGrade(product);
    if (!grade) continue;
    const price = getPrice(product);
    const warranty = typeof product.fullSpecs.warranty === "string" ? product.fullSpecs.warranty.trim() : undefined;
    const version = productVariant(product)?.label;
    const specs = [product.specs.cpu, product.specs.ram, product.specs.storage, product.fullSpecs.graphics];
    const key = JSON.stringify([grade, price, warranty, version, ...specs]
      .map((value) => typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : value));
    if (!unique.has(key)) unique.set(key, { id: product.id, grade, price, warranty, version });
  }

  const offers = [...unique.values()];
  if (!offers.some((offer) => offer.id === current.id) || new Set(offers.map(({ grade }) => grade)).size < 2) return [];
  const gradeOrder = Object.keys(PRODUCT_GRADES);
  return offers.sort((a, b) => gradeOrder.indexOf(a.grade) - gradeOrder.indexOf(b.grade)
    || a.price - b.price || a.id - b.id);
}
