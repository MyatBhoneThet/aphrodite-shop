import { effectiveProductPrice } from "./promotions";
import type { Product } from "../data/products";

/**
 * Written into full_specs by the sheet sync when rows of one model differ
 * only in specs, e.g. a laptop sold with 256 GB or 512 GB (see
 * splitSpecVariants in google-sheets.ts). Each version stays its own product
 * with its own stock; this only tells the website to show them together.
 */
export type ProductVariantInfo = { group: string; model: string; label: string };

export type ProductVariantOption = {
  id: number;
  label: string;
  price: number;
  regularPrice?: number;
  stock: Product["stock"];
};

const GROUP_PATTERN = /^[a-f0-9]{16}$/;
const byLabel = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function productVariant(
  product: Pick<Product, "fullSpecs">
): ProductVariantInfo | null {
  const value = product.fullSpecs?.variant as Partial<ProductVariantInfo> | undefined;
  if (
    !value ||
    typeof value.group !== "string" ||
    !GROUP_PATTERN.test(value.group) ||
    typeof value.model !== "string" ||
    typeof value.label !== "string"
  ) {
    return null;
  }
  return { group: value.group, model: value.model, label: value.label };
}

export function productModelName(product: Product) {
  return productVariant(product)?.model ?? product.name;
}

export function isSameVariantGroup(left: Product, right: Product) {
  return productListingKey(left) === productListingKey(right);
}

export type ProductGroup<T extends Product> = {
  /** The version the card links to: the first one in stock. */
  product: T;
  /** Model name without the version label, when there is more than one version. */
  model: string | null;
  /** Two or more versions, or empty for an ordinary product. */
  options: ProductVariantOption[];
};

const LISTING_METADATA = new Set([
  "gallery", "galleryManagedBy", "photoSource", "promotion", "variant",
  "archived", "deleted", "code", "serialNumber", "sn", "deliveryStockLocations",
]);

function normalizeListingValue(value: unknown): unknown {
  if (typeof value === "string") return value.trim().toLowerCase().replace(/\s+/g, " ");
  if (Array.isArray(value)) return value.map(normalizeListingValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key, entry]) => !LISTING_METADATA.has(key) && entry !== undefined && entry !== null && entry !== "")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, normalizeListingValue(entry)]));
  }
  return value;
}

/** The displayed model. Inventory, price and checkout stay tied to each product ID. */
export function productListingKey(product: Product): string {
  return JSON.stringify(normalizeListingValue([
    product.type === "laptop" ? "" : product.sourceSheet ?? "",
    product.type,
    product.category,
    product.brand,
    productModelName(product) || product.id,
  ]));
}

function versionKey(product: Product) {
  return JSON.stringify(normalizeListingValue([
    product.sourceSheet ?? "", productVariant(product)?.label, product.specs, product.fullSpecs,
  ]));
}

function chooseListing(products: Product[]) {
  return [...products].sort((a, b) => {
    const aPrice = effectiveProductPrice(a);
    const bPrice = effectiveProductPrice(b);
    return Number(b.stock === "In Stock") - Number(a.stock === "In Stock")
      || (aPrice > 0 ? aPrice : Infinity) - (bPrice > 0 ? bPrice : Infinity)
      || a.id - b.id;
  })[0];
}

function shortFeature(value: unknown) {
  if (typeof value !== "string" || /[•·|;\n]/.test(value.trim())) return "";
  const label = value.trim()
    .replace(/^(?:CPU|Processor|RAM|Memory|SSD|Storage|GPU|Graphics|Display)\s*:\s*/i, "")
    .replace(/\s+Processor$/i, "")
    .replace(/\s+/g, " ");
  return label.length <= 24 ? label : "";
}

function shortDisplay(value: unknown) {
  if (typeof value !== "string") return "";
  const size = value.match(/\b(\d{1,2}(?:\.\d+)?)\s*[-–]?\s*(?:in(?:ch(?:es)?)?\b|["″])/i)?.[1];
  return size ? `${Number(size)}-inch` : shortFeature(value);
}

function shortCapacity(value: unknown) {
  if (typeof value !== "string") return "";
  const capacity = value.match(/\b(\d+(?:\.\d+)?)\s*(GB|TB)\b/i);
  return capacity ? `${capacity[1]} ${capacity[2].toUpperCase()}` : shortFeature(value);
}

/** Prefer the one field that distinguishes the most choices. */
function bestDifference(features: string[][]) {
  let best = -1;
  let score = 1;
  for (let column = 0; column < (features[0]?.length ?? 0); column++) {
    const values = features.map(row => row[column].toLowerCase());
    const count = new Set(values).size;
    const candidate = count + (count > 1 && values.every(Boolean) ? 0.5 : 0);
    if (candidate > score) {
      best = column;
      score = candidate;
    }
  }
  return best;
}

function compactVariantLabels(features: string[][]) {
  const primary = bestDifference(features);
  const labels = features.map(row => row[primary] ?? "");
  const duplicates = new Map<string, number[]>();
  labels.forEach((label, index) => {
    const key = label.toLowerCase();
    const indices = duplicates.get(key) ?? [];
    indices.push(index);
    duplicates.set(key, indices);
  });
  for (const indices of duplicates.values()) {
    if (indices.length < 2) continue;
    const secondary = bestDifference(indices.map(index => features[index]));
    if (secondary < 0) continue;
    for (const index of indices) {
      const label = [labels[index], features[index][secondary]].filter(Boolean).join(" · ");
      if (label.length <= 36) labels[index] = label;
    }
  }
  return labels;
}

/** Pick distinct variants and label them with the specifications that differ. */
export function variantOptions(products: Product[], selectedId?: number): ProductVariantOption[] {
  const versions = new Map<string, Product[]>();
  for (const product of products) {
    const key = versionKey(product);
    const members = versions.get(key);
    if (members) members.push(product);
    else versions.set(key, [product]);
  }
  const distinct = [...versions.values()]
    .map(members => members.find(product => product.id === selectedId) ?? chooseListing(members))
    .sort((a, b) => a.id - b.id);
  const features = distinct.map(product => {
    const { specs, fullSpecs } = product;
    return [
      shortDisplay(specs.display ?? fullSpecs.display),
      shortFeature(productVariant(product)?.label),
      shortCapacity(specs.ram ?? fullSpecs.ram),
      shortCapacity(specs.storage ?? fullSpecs.storage),
      shortFeature(specs.cpu ?? fullSpecs.processor),
      shortFeature(fullSpecs.graphics),
      shortFeature(fullSpecs.color),
      shortFeature(fullSpecs.condition),
      shortFeature(fullSpecs.warranty),
      product.sourceSheet === "Used Laptops" ? "Used Laptops" : product.sourceSheet === "Laptops" ? "New & Clearance" : "",
    ];
  });
  const labels = distinct.length === 1 ? [features[0][1]] : compactVariantLabels(features);
  const labelCounts = new Map<string, number>();
  for (const label of labels) {
    const key = label.toLowerCase();
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }
  return distinct.map((product, index) => {
    const label = labels[index];
    const price = effectiveProductPrice(product);
    return {
      id: product.id,
      label: label
        ? labelCounts.get(label.toLowerCase()) === 1 ? label : `${label} · ${index + 1}`
        : `Option ${index + 1}`,
      price,
      ...(price < product.price ? { regularPrice: product.price } : {}),
      stock: product.stock,
    };
  }).sort((left, right) => byLabel.compare(left.label, right.label));
}

/** One card per model, with direct links to its distinct variants. */
export function groupProductVariants<T extends Product>(products: T[]): ProductGroup<T>[] {
  const byGroup = new Map<string, T[]>();
  for (const product of products) {
    const key = productListingKey(product);
    const members = byGroup.get(key);
    if (members) members.push(product);
    else byGroup.set(key, [product]);
  }

  return [...byGroup.values()].map(members => {
    if (members.length === 1) return { product: members[0], model: null, options: [] };

    const options = variantOptions(members);
    const chosen = options.find(option => option.stock === "In Stock" && option.price > 0)
      ?? options.find(option => option.stock === "In Stock")
      ?? options[0];
    return {
      product: members.find(member => member.id === chosen.id) ?? members[0],
      model: options.length > 1 ? productModelName(members[0]) : null,
      options: options.length > 1 ? options : [],
    };
  });
}
