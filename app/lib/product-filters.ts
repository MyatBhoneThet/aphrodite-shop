import { availableProductGrade, type ProductGrade } from "./product-grades";
import { effectiveProductPrice } from "./promotions";
import type { Product } from "../data/products";
import { getProductFamily, type ProductFamily } from "./product-specifications";

export type ProductFilterState = {
  minPrice: string;
  maxPrice: string;
  type: "all" | ProductFamily;
  category: string;
  stock: "all" | Product["stock"];
  grade: "all" | ProductGrade;
  brand: string;
  sort: "recommended" | "price-asc" | "price-desc" | "name";
};

export const EMPTY_PRODUCT_FILTERS: ProductFilterState = {
  minPrice: "",
  maxPrice: "",
  type: "all",
  category: "all",
  stock: "all",
  grade: "all",
  brand: "all",
  sort: "recommended",
};

export function countActiveProductFilters(filters: ProductFilterState) {
  return [
    filters.minPrice,
    filters.maxPrice,
    filters.type !== "all",
    filters.category !== "all",
    filters.stock !== "all",
    filters.grade !== "all",
    filters.brand !== "all",
    filters.sort !== "recommended",
  ].filter(Boolean).length;
}

export function filterAndSortProducts(
  products: Product[],
  filters: ProductFilterState
) {
  const minimum =
    filters.minPrice.trim() === "" ? null : Number(filters.minPrice);
  const maximum =
    filters.maxPrice.trim() === "" ? null : Number(filters.maxPrice);

  return products
    .filter((product) => {
      const price = effectiveProductPrice(product);
      const priceRequested = (minimum !== null && Number.isFinite(minimum)) || (maximum !== null && Number.isFinite(maximum));
      if (priceRequested && (!Number.isFinite(price) || price <= 0)) return false;
      if (
        Number.isFinite(minimum) &&
        minimum !== null &&
        effectiveProductPrice(product) < minimum
      ) {
        return false;
      }

      if (
        Number.isFinite(maximum) &&
        maximum !== null &&
        effectiveProductPrice(product) > maximum
      ) {
        return false;
      }

      if (filters.type !== "all" && getProductFamily(product) !== filters.type) {
        return false;
      }

      if (filters.category !== "all" && catalogCategory(product.category).toLowerCase() !== catalogCategory(filters.category).toLowerCase()) {
        return false;
      }

      if (filters.stock !== "all" && product.stock !== filters.stock) {
        return false;
      }

      if (filters.grade !== "all" && availableProductGrade(product) !== filters.grade) return false;

      if (filters.brand !== "all" && product.brand.trim().toLowerCase() !== filters.brand.trim().toLowerCase()) {
        return false;
      }

      return true;
    })
    .sort((left, right) => {
      if (filters.sort === "price-asc" || filters.sort === "price-desc") {
        const leftPriced = effectiveProductPrice(left) > 0, rightPriced = effectiveProductPrice(right) > 0;
        if (leftPriced !== rightPriced) return leftPriced ? -1 : 1;
      }
      if (filters.sort === "price-asc") return effectiveProductPrice(left) - effectiveProductPrice(right);
      if (filters.sort === "price-desc") return effectiveProductPrice(right) - effectiveProductPrice(left);
      if (filters.sort === "name") return left.name.localeCompare(right.name);
      return 0;
    });
}


export function catalogCategory(value: string) {
  const key = value.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  const aliases: Record<string,string> = { "mobo":"Motherboard", "motherboard":"Motherboard", "pc ram":"RAM", "ram":"RAM", "mini pc":"Mini PC", "nuc":"Mini PC", "pc case":"PC Case", "case":"PC Case", "cpu cooler":"Cooling", "cpu fan":"Cooling", "pc fan":"Cooling", "cooling":"Cooling", "mouse pad":"Mouse pad", "laptop ram":"Laptop RAM" };
  return aliases[key] ?? value.trim();
}


export function catalogBrands(products: Product[]) {
  const brands = new Map<string,string>();
  for (const product of products) {
    const brand=product.brand.trim();
    if (brand && !brands.has(brand.toLowerCase())) brands.set(brand.toLowerCase(),brand);
  }
  return [...brands.values()].sort((a,b)=>a.localeCompare(b));
}
