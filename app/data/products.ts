export type UserRole = "normal" | "wholesale" | "b2b" | "staff" | "admin";

export type ProductType = "laptop" | "accessory";

export type Product = {
  id: number;
  /** Server-computed display grouping for compact catalogue responses. */
  listingKey?: string;
  name: string;
  type: ProductType;
  /** Production workbook tab this product was synced from
   *  ("Laptops" | "Accessories" | "PC Parts"); absent for manual products. */
  sourceSheet?: string;
  category: string;
  brand: string;
  price: number;
  /** Effective price for an eligible B2B viewer, including retail fallback. */
  customerPrice?: number;
  /** Legacy single wholesale price. No longer used for pricing (quantity
   *  tiers are authoritative) and never sent to non-admin clients. */
  wholesalePrice?: number;
  image: string;
  model3D?: string;
  stock: "In Stock" | "Out of Stock";
  /** Authoritative numeric inventory. Only serialized for admins. */
  stockQuantity?: number;
  /** Public stock total for a product backed by individually identified units. */
  availableQuantity?: number;
  specs: {
    [key: string]: unknown;
    cpu?: string;
    ram?: string;
    storage?: string;
    display?: string;
    detail?: string;
  };
  fullSpecs: {
    modelNumber?: string;
    comingSoon?: boolean;
    deliveryStockLocations?: { status: string; quantity: number }[];
    [key: string]: unknown;
    processor?: string;
    ram?: string;
    storage?: string;
    graphics?: string;
    display?: string;
    battery?: string;
    weight?: string;
    ports?: string;
    operatingSystem?: string;
    warranty?: string;
    condition?: string;
    color?: string;
    detail?: string;
  };
};

export function isComingSoonProduct(product: Pick<Product, "stock" | "fullSpecs">) {
  return product.stock === "Out of Stock" && product.fullSpecs.comingSoon === true;
}

export function isStorefrontProductAvailable(product: Pick<Product, "stock" | "fullSpecs">) {
  return !product.fullSpecs.archived && (product.stock === "In Stock" || isComingSoonProduct(product));
}
