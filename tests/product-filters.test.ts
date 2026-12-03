import { describe, expect, it } from "vitest";
import type { Product } from "../app/data/products";
import {
  EMPTY_PRODUCT_FILTERS,
  catalogBrands,
  filterAndSortProducts,
} from "../app/lib/product-filters";

function product(
  id: number,
  price: number,
  overrides: Partial<Product> = {}
): Product {
  return {
    id,
    name: `Product ${id}`,
    type: "laptop",
    category: "Laptop",
    brand: "Apple",
    price,
    image: "/product.png",
    stock: "In Stock",
    specs: {},
    fullSpecs: {},
    ...overrides,
  };
}

const products = [
  product(1, 56_900),
  product(2, 33_500, { brand: "Acer", name: "Acer Swift" }),
  product(3, 2_890, {
    type: "accessory",
    category: "Accessories",
    brand: "Keychron",
    stock: "Out of Stock",
  }),
  product(4, 12_000, {
    type: "accessory",
    sourceSheet: "PC Parts",
    category: "CPU",
    brand: "AMD",
  }),
];

describe("storefront product filters", () => {
  it("combines price, type, brand, and stock filters", () => {
    const result = filterAndSortProducts(products, {
      ...EMPTY_PRODUCT_FILTERS,
      minPrice: "30000",
      maxPrice: "40000",
      type: "laptop",
      brand: "Acer",
      stock: "In Stock",
    });

    expect(result.map((item) => item.id)).toEqual([2]);
  });

  it("sorts the filtered catalogue by price", () => {
    const result = filterAndSortProducts(products, {
      ...EMPTY_PRODUCT_FILTERS,
      sort: "price-asc",
    });

    expect(result.map((item) => item.price)).toEqual([
      2_890, 12_000, 33_500, 56_900,
    ]);
  });

  it("separates PC parts from accessories and filters exact categories", () => {
    const pcParts = filterAndSortProducts(products, {
      ...EMPTY_PRODUCT_FILTERS,
      type: "pc_part",
      category: "CPU",
    });

    expect(pcParts.map((item) => item.id)).toEqual([4]);
  });
});


it("combines case variants of a brand from the new sheets",()=>{
 expect(catalogBrands([product(1,100,{brand:" ASUS "}),product(2,100,{brand:"Asus"}),product(3,100,{brand:"MSI"})])).toEqual(["ASUS","MSI"]);
});


it("does not treat a pending price as zero-cost stock when filtering by budget",()=>{
 const items=[product(1,0),product(2,100),product(3,200)];
 expect(filterAndSortProducts(items,{...EMPTY_PRODUCT_FILTERS,maxPrice:"150"}).map(p=>p.id)).toEqual([2]);
 expect(filterAndSortProducts(items,{...EMPTY_PRODUCT_FILTERS,sort:"price-asc"}).map(p=>p.id)).toEqual([2,3,1]);
 expect(filterAndSortProducts(items,{...EMPTY_PRODUCT_FILTERS})).toHaveLength(3);
});
