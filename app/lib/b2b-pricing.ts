import type { Product } from "../data/products";
import type { Profile } from "./supabase";

export function isB2bApproved(profile: Partial<Pick<Profile, "role" | "b2b_status">> | null | undefined) {
  return profile?.role === "b2b" && profile.b2b_status === "approved";
}

export function withB2bPrice(product: Product, b2bPrice?: number | null): Product {
  return b2bPrice === undefined ? product : {
    ...product,
    customerPrice: b2bPrice ?? product.price,
    fullSpecs: { ...product.fullSpecs, promotion: null },
  };
}
