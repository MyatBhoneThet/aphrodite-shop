"use client";

import Link from "next/link";
import { formatProductPrice } from "../lib/format";
import { useLanguage } from "../lib/language";
import type { LaptopOffer } from "../lib/laptop-offers";
import { PRODUCT_GRADES } from "../lib/product-grades";

export default function LaptopConditionPicker({ offers, productId }: { offers: LaptopOffer[]; productId: number }) {
  const { text } = useLanguage();
  if (offers.length < 2) return null;

  return (
    <section aria-labelledby="laptop-condition-heading" className="mt-5 sm:mt-6">
      <h2 id="laptop-condition-heading" className="text-sm font-bold text-zinc-700">
        {text("Choose condition")}
      </h2>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {offers.map((offer) => {
          const selected = offer.id === productId;
          const grade = PRODUCT_GRADES[offer.grade];
          return (
            <Link
              key={offer.id}
              href={`/products/${offer.id}`}
              prefetch={false}
              aria-current={selected ? "true" : undefined}
              className={`rounded-xl border-2 px-3 py-2.5 text-left transition focus-visible:outline-red-600 ${
                selected ? "border-red-600 bg-red-50" : "border-zinc-200 bg-white hover:border-red-300"
              }`}
            >
              <span className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${grade.color}`}>{text(grade.label)}</span>
              <span className="mt-1 block font-bold text-zinc-900">{formatProductPrice(offer.price)}</span>
              <span className="block text-xs font-semibold text-emerald-800">{text("In Stock")}</span>
              {(offer.version || offer.warranty) && (
                <span className="mt-1 block break-words text-xs text-zinc-600">
                  {[offer.version, offer.warranty && `${offer.warranty} ${text("Warranty")}`].filter(Boolean).join(" · ")}
                </span>
              )}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
