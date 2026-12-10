"use client";

import { useEffect, useState } from "react";
import type { Product } from "../data/products";
import { CATALOG_BATCH_SIZE, shuffleProducts, type CatalogSection } from "./catalog";
import { authHeaders } from "./client-auth";

export function useStorefrontCatalog(section?: CatalogSection) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const request = new AbortController();

    async function loadProducts() {
      setProducts([]);
      setLoading(true);
      setError("");

      try {
        const seen = new Set<number>();
        for (let offset = 0; offset < 10_000; offset += CATALOG_BATCH_SIZE) {
          const params = new URLSearchParams({
            view: "catalog", limit: String(CATALOG_BATCH_SIZE), offset: String(offset),
          });
          if (section) params.set("sourceSheet", section);
          const response = await fetch(`/api/products?${params}`, {
            headers: authHeaders(), cache: "no-store", signal: request.signal,
          });
          const data = (await response.json()) as { products?: Product[]; error?: string };
          if (!response.ok || !data.products) throw new Error(data.error ?? "Unable to load products.");
          if (request.signal.aborted) return;

          const next = [];
          for (const product of data.products) {
            if (seen.has(product.id)) continue;
            seen.add(product.id);
            next.push(product);
          }
          const page = section ? next : shuffleProducts(next);
          setProducts((loaded) => [...loaded, ...page]);
          setLoading(false);
          if (data.products.length < CATALOG_BATCH_SIZE) break;
        }
      } catch (loadError) {
        if (request.signal.aborted) return;
        setError(loadError instanceof Error ? loadError.message : "Unable to load products.");
        setLoading(false);
      }
    }

    void loadProducts();
    return () => request.abort();
  }, [section, revision]);

  return { products, loading, error, reload: () => setRevision((value) => value + 1) };
}
