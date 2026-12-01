// The keys are stored with products and used to generate stable source keys.
const productionSheetTitles = {
  Laptops: "New & Clearance Laptops",
  "Used Laptops": "Used Laptop",
  Accessories: "Accessories",
  "PC Parts": "PC Components",
} as const;

export type ProductionSheetName = keyof typeof productionSheetTitles;

const compactProductColumns = {
  statusCode: "In-Stock Status",
  stockStatus: "Status",
  b2bPrice: "B2B Price update",
  wholesalePrice: "Wholesale & SI Price update",
};

export const sheetProductColumns: Record<ProductionSheetName, {
  statusCode: string;
  stockStatus: string;
  b2bPrice?: string;
  wholesalePrice?: string;
}> = {
  Laptops: compactProductColumns,
  "Used Laptops": {
    statusCode: "In-stk",
    stockStatus: "Status",
    b2bPrice: "B2B Price update",
    wholesalePrice: "Wholesale Price (MMK)",
  },
  Accessories: compactProductColumns,
  "PC Parts": compactProductColumns,
};

export type LaptopSheetName = "Laptops" | "Used Laptops";

export function isLaptopSheet(value: unknown): value is LaptopSheetName {
  return value === "Laptops" || value === "Used Laptops";
}

export function isProductionSheetName(value: unknown): value is ProductionSheetName {
  return typeof value === "string" && Object.hasOwn(productionSheetTitles, value);
}

export const productionSheetNames = Object.keys(productionSheetTitles).filter(isProductionSheetName);

export function productionSheetTitle(sheet: string) {
  return isProductionSheetName(sheet) ? productionSheetTitles[sheet] : sheet;
}
