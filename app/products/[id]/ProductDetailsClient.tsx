"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { isComingSoonProduct, type Product, type UserRole } from "../../data/products";
import ProductPrice from "../../components/ProductPrice";
import ProductGradeBadge from "../../components/ProductGradeBadge";
import LaptopConditionPicker from "../../components/LaptopConditionPicker";
import { classifyLaptopCondition } from "../../lib/product-grades";
import type { LaptopOffer } from "../../lib/laptop-offers";
import ProductShare from "../../components/ProductShare";
import { effectiveProductPrice } from "../../lib/promotions";
import ProductGallery from "../../components/ProductGallery";
import BrandLogo from "../../components/BrandLogo";
import ProductAlertButtons, {
  type FollowedAlert,
} from "../../components/ProductAlertButtons";
import { authHeaders } from "../../lib/client-auth";
import { formatCurrency, formatProductPrice } from "../../lib/format";
import {
  productVariant,
  type ProductVariantOption,
} from "../../lib/product-variants";
import { getProductSpecifications } from "../../lib/product-specifications";
import { useCurrentUser } from "../../lib/useCurrentUser";
import { useLanguage } from "../../lib/language";
import { useDeliveryEstimate } from "../../lib/useDeliveryEstimate";
import DeliveryEstimateBadge from "../../components/DeliveryEstimateBadge";
import { APHRODITE_BRANCHES, telHref } from "../../lib/contact-info";
import {
  addGuestLine,
  readGuestCart,
  writeGuestCart,
} from "../../lib/guest-cart";

type PublicTier = { minQuantity: number; unitPrice: number };

type Pricing = {
  b2b?: true;
  promotional?: boolean;
  quantity: number;
  retailUnitPrice: number;
  unitPrice: number;
  lineTotal: number;
  savings: number;
  tierMinQuantity: number | null;
  label: string;
  nextTier: { minQuantity: number; unitPrice: number; unitsAway: number } | null;
  wholesaleEligible: boolean;
};

export type ProductResponse = {
  product: Product & { tiers?: PublicTier[] };
  pricing: Pricing;
  wholesale: boolean;
  relatedProducts: Product[];
  variants?: ProductVariantOption[];
  conditionOffers?: LaptopOffer[];
};

export default function ProductDetailsClient({
  initial = null,
}: {
  /** Public (signed-out) view rendered on the server; replaced by the viewer's own view after load. */
  initial?: ProductResponse | null;
}) {
  const { t, text } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const productId = Number(pathname.split("/")[2]);

  const { user: currentUser, status: userStatus } = useCurrentUser();
  const deliveryEstimate = useDeliveryEstimate(Boolean(currentUser && currentUser.role !== "admin" && currentUser.role !== "staff"));
  const [product, setProduct] = useState<ProductResponse["product"] | null>(initial?.product ?? null);
  const [pricing, setPricing] = useState<Pricing | null>(initial?.pricing ?? null);
  const [isWholesale, setIsWholesale] = useState(initial?.wholesale ?? false);
  const [quantity, setQuantity] = useState(1);
  const [relatedProducts, setRelatedProducts] = useState<Product[]>(initial?.relatedProducts ?? []);
  const [variants, setVariants] = useState<ProductVariantOption[]>(initial?.variants ?? []);
  const [conditionOffers, setConditionOffers] = useState<LaptopOffer[]>(initial?.conditionOffers ?? []);
  const [isLoading, setIsLoading] = useState(!initial);
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [wishlistItemId, setWishlistItemId] = useState<string | null>(null);
  const [cartMessage, setCartMessage] = useState("");
  const [cartAdded, setCartAdded] = useState(false);
  // Add-to-cart feedback you cannot miss: the button shows it is working and
  // then turns green, a popup confirms, and a pill keeps saying what is in the cart.
  const [isAdding, setIsAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [addedToast, setAddedToast] = useState<{ name: string; quantity: number } | null>(null);
  const [inCart, setInCart] = useState(0);
  const addedTimers = useRef<number[]>([]);
  const [alerts, setAlerts] = useState<FollowedAlert[]>([]);

  // Pricing is always computed server-side; changing the quantity refetches
  // the quote so tier selection stays out of the UI.
  useEffect(() => {
    let cancelled = false;

    async function loadProduct() {
      const response = await fetch(
        `/api/products/${productId}?quantity=${quantity}`,
        { headers: authHeaders(), cache: "no-store" }
      );

      if (cancelled) return;

      if (!response.ok) {
        setProduct(null);
        setRelatedProducts([]);
        setVariants([]);
        setConditionOffers([]);
        setIsLoading(false);
        return;
      }

      const data = (await response.json()) as ProductResponse;

      if (cancelled) return;

      setProduct(data.product);
      setPricing(data.pricing);
      setIsWholesale(data.wholesale);
      setRelatedProducts(data.relatedProducts);
      setVariants(data.variants ?? []);
      setConditionOffers(data.conditionOffers ?? []);
      setIsLoading(false);
    }

    void loadProduct();
    // Refresh scheduled promotions and wholesale eligibility while this quote is open.
    const timer = window.setInterval(() => void loadProduct(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [productId, quantity, currentUser?.id, currentUser?.role, currentUser?.b2b_status]);

  // How many of this product are already in the cart, so it is visible
  // before anyone presses the button again.
  useEffect(() => {
    let cancelled = false;

    async function loadInCart() {
      if (userStatus === "checking") return;
      if (!currentUser) {
        const line = readGuestCart().find((entry) => entry.productId === productId);
        if (!cancelled) setInCart(line?.quantity ?? 0);
        return;
      }
      if (currentUser.role === "admin" || currentUser.role === "staff") return;

      const response = await fetch("/api/cart", { headers: authHeaders(), cache: "no-store" }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const data = (await response.json().catch(() => null)) as { items?: { product_id: number; quantity: number }[] } | null;
      if (cancelled) return;
      setInCart((data?.items ?? []).filter((item) => item.product_id === productId).reduce((sum, item) => sum + item.quantity, 0));
    }

    const timer = window.setTimeout(() => void loadInCart(), 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentUser, userStatus, productId]);

  useEffect(() => {
    const timers = addedTimers.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);

  useEffect(() => {
    async function loadWishlist() {
      if (!currentUser || !product) {
        setIsWishlisted(false);
        setWishlistItemId(null);
        return;
      }

      const response = await fetch("/api/wishlist", {
        headers: authHeaders(),
      });

      if (!response.ok) return;

      const data = (await response.json()) as {
        items: { id: string; product_id: number; product: Product }[];
      };
      const item = data.items.find((entry) => entry.product_id === product.id);

      setIsWishlisted(Boolean(item));
      setWishlistItemId(item?.id ?? null);
    }

    loadWishlist();
  }, [currentUser, product]);

  useEffect(() => {
    async function loadAlerts() {
      if (!currentUser || !product) {
        setAlerts([]);
        return;
      }

      const response = await fetch("/api/alerts", {
        headers: authHeaders(),
        cache: "no-store",
      });

      // A missing alerts table (migration not run yet) must not break the
      // product page -- the follow buttons simply stay unset.
      if (!response.ok) return;

      const data = (await response.json()) as { alerts: FollowedAlert[] };
      setAlerts(data.alerts);
    }

    void loadAlerts();
  }, [currentUser, product]);

  const recentlyViewedCustomer =
    currentUser?.id ?? currentUser?.email ?? null;
  const recentlyViewedRole = currentUser?.role;
  const recentlyViewedProductId = product?.id;

  useEffect(() => {
    if (
      !recentlyViewedCustomer ||
      recentlyViewedRole === "admin" ||
      !recentlyViewedProductId
    ) {
      return;
    }

    void fetch("/api/recently-viewed", {
      method: "POST",
      headers: {
        ...authHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ product_id: recentlyViewedProductId }),
    });
  }, [
    recentlyViewedCustomer,
    recentlyViewedProductId,
    recentlyViewedRole,
  ]);

  const userRole: UserRole = currentUser?.role ?? "normal";

  const specification = useMemo(
    () => (product ? getProductSpecifications(product) : null),
    [product]
  );

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-white text-zinc-950">
        {text("Loading product...")}
      </main>
    );
  }

  if (!product) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-white px-5 text-center text-zinc-950">
        <div>
          <h1 className="text-3xl font-bold">{t("detail.notFound")}</h1>

          <p className="mt-3 text-zinc-500">
            {text("The product you are looking for does not exist.")}
          </p>

          <Link
            href="/"
            className="mt-6 inline-block rounded-full bg-red-600 px-6 py-3 font-semibold text-white"
          >
            {text("Back to Store")}
          </Link>
        </div>
      </main>
    );
  }

  const displayPrice = pricing?.unitPrice ?? effectiveProductPrice(product);
  const comingSoon = isComingSoonProduct(product);
  const isChangingVariant = product.id !== productId;
  // With version buttons, the title is the model and the selected button says which version.
  const modelName =
    variants.length > 1 ? productVariant(product)?.model ?? product.name : product.name;

  function goToPreviousPage() {
    if (window.history.length > 1) {
      router.back();
    } else {
      router.push("/");
    }
  }

  function announceAdded(productItem: Product, addedQuantity: number) {
    addedTimers.current.forEach((timer) => window.clearTimeout(timer));
    setInCart((count) => count + addedQuantity);
    setJustAdded(true);
    setAddedToast({ name: productItem.name, quantity: addedQuantity });
    addedTimers.current = [
      window.setTimeout(() => setJustAdded(false), 2500),
      window.setTimeout(() => setAddedToast(null), 6000),
    ];
  }

  async function addToCart(productItem: Product) {
    if (isAdding) return;
    setCartAdded(false);

    if (productItem.stock === "Out of Stock") {
      setCartMessage(t("detail.outOfStockMessage"));
      return;
    }

    if (!currentUser) {
      // No account needed to start a cart: it is kept in this browser and
      // moves into the real cart when the visitor logs in at checkout.
      writeGuestCart(addGuestLine(readGuestCart(), productItem.id, quantity));
      setCartMessage(text("Added to your cart. You only need to log in when you check out."));
      setCartAdded(true);
      announceAdded(productItem, quantity);
      return;
    }

    setIsAdding(true);
    try {
      const response = await fetch("/api/cart", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify({ product_id: productItem.id, quantity }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        setCartMessage(data?.error ?? "Unable to add product to cart.");
        return;
      }

      setCartMessage(t("detail.addedToCart"));
      setCartAdded(true);
      announceAdded(productItem, quantity);
    } catch {
      setCartMessage(text("Could not add it to your cart. Check your connection and try again."));
    } finally {
      setIsAdding(false);
    }
  }

  async function toggleWishlist(productItem: Product) {
    if (!currentUser) {
      setCartMessage(t("detail.loginToSave"));
      return;
    }

    const response =
      isWishlisted && wishlistItemId
        ? await fetch(`/api/wishlist/${wishlistItemId}`, {
            method: "DELETE",
            headers: authHeaders(),
          })
        : await fetch("/api/wishlist", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...authHeaders(),
            },
            body: JSON.stringify({ product_id: productItem.id }),
          });

    if (!response.ok) {
      const data = (await response.json()) as { error?: string };
      setCartMessage(data.error ?? "Unable to update wishlist.");
      return;
    }

    const data = (await response.json()) as {
      items: { id: string; product_id: number; product: Product }[];
    };
    const item = data.items.find((entry) => entry.product_id === productItem.id);

    setIsWishlisted(Boolean(item));
    setWishlistItemId(item?.id ?? null);
  }

  return (
    <main className="min-h-screen bg-white pb-28 text-zinc-950 lg:pb-0">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-5 sm:py-5">
          <Link href="/" className="w-28 shrink-0 text-2xl font-bold text-red-600 sm:w-auto">
            <BrandLogo className="h-9 sm:h-12" />
          </Link>

          <button
            type="button"
            onClick={goToPreviousPage}
            className="shrink-0 rounded-full border px-3 py-2 text-xs sm:px-5 sm:text-sm"
          >
            ← {text("Back")}
          </button>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-5 sm:py-10">
        <div className="grid gap-7 sm:gap-10 lg:grid-cols-2">
          <div>
            <div className="sticky top-8">
              <ProductGallery key={product.id} product={product} />
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-red-600 sm:text-sm">
              {product.brand}
            </p>

            <h1 className="mt-2 text-2xl font-bold leading-tight sm:mt-3 sm:text-3xl md:text-4xl">
              {modelName}
            </h1>

            {product.fullSpecs.modelNumber && (
              <p className="mt-1.5 break-words text-xs text-zinc-500 sm:text-sm">({product.fullSpecs.modelNumber})</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 sm:mt-4">
              <p className="text-sm text-zinc-500 sm:text-lg">{text(product.category)}</p>
              <ProductGradeBadge product={product} />
            </div>

            <p
              className={`mt-4 inline-block rounded-full px-3 py-1.5 text-xs font-bold sm:mt-5 sm:px-4 sm:py-2 sm:text-sm ${
                product.stock === "In Stock"
                  ? "bg-green-100 text-green-700"
                  : comingSoon ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-700"
              }`}
            >
              {product.availableQuantity != null && product.stock === "In Stock"
                ? `${product.availableQuantity} ${text("In Stock")}`
                : comingSoon ? text("Coming Soon") : text(product.stock)}
            </p>

            <LaptopConditionPicker offers={conditionOffers} productId={productId} />

            {variants.length > 1 && (
              <div className="mt-5 sm:mt-6">
                <p className="text-xs font-bold uppercase tracking-wide text-zinc-500 sm:text-sm">
                  {text("Choose version")}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 sm:mt-3 sm:gap-3">
                  {variants.map((option) => {
                    const selected = option.id === productId;
                    const soldOut = option.stock !== "In Stock";

                    return (
                      <Link
                        key={option.id}
                        href={`/products/${option.id}`}
                        replace
                        scroll={false}
                        aria-current={selected ? "true" : undefined}
                        onClick={(event) => {
                          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          event.preventDefault();
                          if (selected) return;
                          setCartMessage("");
                          window.history.replaceState(null, "", `/products/${option.id}`);
                        }}
                        className={`min-w-0 max-w-full rounded-xl border-2 px-3 py-2.5 text-left transition sm:min-w-36 sm:rounded-2xl sm:px-5 sm:py-3 ${
                          selected
                            ? "border-red-600 bg-red-50"
                            : "border-zinc-200 bg-white hover:border-red-300"
                        }`}
                      >
                        <span className="block text-sm font-bold leading-5 sm:text-base sm:leading-normal">{option.label}</span>
                        <span
                          className={`mt-0.5 block text-[11px] font-semibold sm:mt-1 sm:text-xs ${
                            soldOut ? "text-red-600" : "text-zinc-500"
                          }`}
                        >
                          {soldOut ? text("Out of stock") : formatProductPrice(option.price)}
                        </span>
                      </Link>
                    );
                  })}
                </div>
                {isChangingVariant && <p role="status" className="mt-3 text-sm text-zinc-500">{text("Updating version...")}</p>}
              </div>
            )}

            <div className={`mt-6 sm:mt-8 ${isChangingVariant ? "opacity-50" : ""}`}>
              <ProductPrice price={displayPrice} regularPrice={product.price} large />
              {pricing?.b2b && <p className="mt-2 text-sm font-semibold text-zinc-500">{text("B2B price")}</p>}
              {product.type === "laptop" && product.stock === "In Stock" && classifyLaptopCondition(product.fullSpecs.condition) === "clearance-b" && (
                <p className="mt-2 text-sm text-zinc-600">{text("Contact us for details about this unit’s condition.")}</p>
              )}
              {pricing?.tierMinQuantity && <p className="mt-2 text-sm font-semibold text-zinc-500">{pricing.label}</p>}

              {product.price > 0 && pricing?.wholesaleEligible && !pricing.tierMinQuantity && !pricing.promotional && (
                <p className="mt-2 text-xs font-semibold text-zinc-500 sm:text-sm">
                  {text("Retail price \u2014 quantity below wholesale tier")}
                </p>
              )}

              {product.price > 0 && isWholesale && pricing?.nextTier && (
                <p className="mt-1 text-xs text-zinc-500 sm:text-sm">
                  Add {pricing.nextTier.unitsAway} more unit(s) to pay{" "}
                  {formatCurrency(pricing.nextTier.unitPrice)}/unit
                </p>
              )}

              {/* Only for visitors who are not signed in: that is who might want a business account. */}
              {userStatus === "ready" && !currentUser && (
                <p className="mt-2 text-xs text-zinc-500">
                  <Link href="/register?type=wholesale" className="font-semibold text-zinc-600 underline underline-offset-2 hover:text-red-600">
                    {text("Business buyer? Wholesale prices")} →
                  </Link>
                </p>
              )}

              <DeliveryEstimateBadge estimate={deliveryEstimate} product={product} />

              {!comingSoon && <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2 sm:mt-5 sm:gap-x-3 sm:gap-y-3">
                <span className="shrink-0 text-xs font-semibold sm:text-sm">{t("detail.quantity")}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuantity(Math.max(1, quantity - 1))}
                    className="h-9 w-9 rounded-full border font-bold"
                    aria-label={t("detail.decrease")}
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={product.availableQuantity ?? 9999}
                    value={quantity}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setQuantity(
                        Number.isFinite(next)
                          ? Math.min(product.availableQuantity ?? 9999, Math.max(1, Math.floor(next)))
                          : 1
                      );
                    }}
                    className="w-20 rounded-xl border px-3 py-2 text-center outline-none focus:border-red-500"
                  />
                  <button
                    type="button"
                    onClick={() => setQuantity(Math.min(product.availableQuantity ?? 9999, quantity + 1))}
                    className="h-9 w-9 rounded-full border font-bold"
                    aria-label={t("detail.increase")}
                  >
                    +
                  </button>
                </div>

                {displayPrice > 0 && pricing && (
                  // On a phone the total drops to its own line instead of squeezing the stepper.
                  <span className="w-full text-xs text-zinc-500 sm:w-auto sm:text-sm">
                    {text("Total:")}{" "}
                    <span className="font-bold text-zinc-900">
                      {formatCurrency(pricing.lineTotal)}
                    </span>
                    {pricing.savings > 0 && (
                      <span className="ml-2 font-semibold text-green-600">
                        Save {formatCurrency(pricing.savings)}
                      </span>
                    )}
                  </span>
                )}
              </div>}

              {product.price > 0 && isWholesale && product.tiers && product.tiers.length > 0 && (
                <div className="mt-6 overflow-hidden rounded-2xl border">
                  <p className="border-b bg-zinc-100 px-4 py-3 text-sm font-bold">
                    {text("Your wholesale quantity pricing")}
                  </p>
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs uppercase text-zinc-500">
                      <tr>
                        <th className="px-4 py-2">{t("detail.quantity")}</th>
                        <th className="px-4 py-2">{t("detail.unitPrice")}</th>
                        <th className="px-4 py-2">{text("vs retail")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(product.tiers[0]?.minQuantity ?? 1) > 1 && (
                        <tr
                          className={
                            pricing && !pricing.tierMinQuantity
                              ? "bg-red-50 font-semibold"
                              : ""
                          }
                        >
                          <td className="px-4 py-2">
                            1–{(product.tiers[0]?.minQuantity ?? 2) - 1}
                          </td>
                          <td className="px-4 py-2">{formatProductPrice(effectiveProductPrice(product))}</td>
                          <td className="px-4 py-2 text-zinc-500">{effectiveProductPrice(product) < product.price ? t("product.promotionalPrice") : t("detail.retail")}</td>
                        </tr>
                      )}
                      {product.tiers.map((tier, index) => {
                        const nextTier = product.tiers?.[index + 1];
                        const range = nextTier
                          ? `${tier.minQuantity}–${nextTier.minQuantity - 1}`
                          : `${tier.minQuantity}+`;
                        const isApplied =
                          pricing?.tierMinQuantity === tier.minQuantity;

                        return (
                          <tr
                            key={tier.minQuantity}
                            className={isApplied ? "bg-red-50 font-semibold" : ""}
                          >
                            <td className="px-4 py-2">{range}</td>
                            <td className="px-4 py-2">
                              {formatCurrency(tier.unitPrice)}
                            </td>
                            <td className="px-4 py-2 text-green-600">
                              −{formatCurrency(product.price - tier.unitPrice)}
                              /unit
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {!isChangingVariant && <div className="mt-6 flex flex-wrap gap-2 sm:mt-8 sm:gap-3">
              {comingSoon ? (
                <a href={telHref(APHRODITE_BRANCHES[0].phones[0])}
                  className="inline-flex min-h-11 items-center rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 sm:px-7 sm:py-3 sm:text-base">
                  {text("Contact staff")}
                </a>
              ) : <button
                type="button"
                onClick={() => void addToCart(product)}
                disabled={product.stock === "Out of Stock" || displayPrice <= 0 || userStatus === "checking" || isAdding}
                className={`hidden min-h-11 rounded-lg px-3 py-2 text-xs font-semibold text-white transition-colors disabled:bg-zinc-400 sm:px-7 sm:py-3 sm:text-base lg:inline-flex lg:items-center ${justAdded ? "bg-emerald-600" : "bg-red-600"}`}>
                {isAdding
                  ? text("Adding…")
                  : justAdded
                    ? `✓ ${text("Added to cart")}`
                    : displayPrice <= 0 ? t("detail.pricePending") : t("detail.addToCart")}
              </button>}
              <button type="button" onClick={() => void toggleWishlist(product)}
                className="min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold sm:px-7 sm:py-3 sm:text-base">
                {isWishlisted ? text("♥ Saved") : text("♡ Add to Wishlist")}
              </button>

              <Link
                href={`/compare?primary=${product.id}`}
                className="min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold sm:px-7 sm:py-3 sm:text-base"
              >
                {text("Compare")}
              </Link>

              <ProductShare
                productId={product.id}
                name={modelName}
                priceText={displayPrice > 0 ? formatCurrency(displayPrice) : ""}
              />
            </div>}

            {currentUser && !isChangingVariant && (
              <ProductAlertButtons
                product={product}
                alerts={alerts}
                onChange={setAlerts}
              />
            )}

            {inCart > 0 && (
              <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200">
                <span aria-hidden="true">✓</span> {inCart} {text("in your cart")} ·{" "}
                <Link href="/cart" className="underline">{text("View cart")}</Link>
              </p>
            )}

            {cartMessage && (
              <p role="status" className="mt-4 rounded-2xl bg-zinc-100 p-4 text-sm">
                {cartMessage}
                {cartAdded && (
                  <>
                    {" "}
                    <Link href="/cart" className="font-bold text-red-600 underline">
                      {text("View cart")}
                    </Link>
                  </>
                )}
              </p>
            )}

            {specification && (
            <div className="mt-8 sm:mt-12">
              <h2 className="text-2xl font-bold sm:text-3xl">{text(specification.title)}</h2>
              <p className="mt-2 text-sm text-zinc-500">
                {text("Only specifications relevant to this product category are shown.")}
              </p>

              <div className="mt-4 overflow-hidden rounded-lg border sm:mt-5">
                {specification.rows.map((row) => (
                  <div
                    key={row.label}
                    className="grid grid-cols-[38%_minmax(0,1fr)] border-b text-sm last:border-b-0 sm:grid-cols-[150px_minmax(0,1fr)] sm:text-base md:grid-cols-[220px_minmax(0,1fr)]"
                  >
                    <div className="bg-zinc-100 p-3 font-semibold sm:p-4">
                      {text(row.label)}
                    </div>

                    <div className="break-words p-3 text-zinc-700 sm:p-4">{row.label === "Category" || row.label === "Availability" ? text(row.value) : row.value}</div>
                  </div>
                ))}
              </div>
            </div>
            )}
          </div>
        </div>

        {relatedProducts.length > 0 && (
          <section className="mt-12 sm:mt-20">
            <h2 className="mb-4 text-2xl font-bold sm:mb-6 sm:text-3xl">{t("detail.related")}</h2>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5">
              {relatedProducts.map((item) => (
                <Link
                  key={item.id}
                  href={`/products/${item.id}`}
                  className="flex h-full min-w-0 flex-col rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm transition hover:-translate-y-1 hover:border-red-300 hover:shadow-xl sm:rounded-[2rem] sm:p-5"
                >
                  <div className="aspect-[4/3] rounded-xl bg-zinc-50 p-2 sm:h-40 sm:aspect-auto sm:rounded-[1.5rem] sm:p-5">
                    <img
                      src={item.image}
                      alt={item.name}
                      className="h-full w-full object-contain"
                    />
                  </div>

                  <h3 className="mt-3 flex-1 text-sm font-medium leading-5 sm:mt-4 sm:text-base sm:leading-normal">{item.name}</h3>

                  <div className="mt-4"><ProductPrice price={effectiveProductPrice(item)} regularPrice={item.price} /></div>
                  {isComingSoonProduct(item) ? (
                    <p className="mt-2 text-xs font-semibold text-amber-800">{text("Coming Soon")} · {text("Contact staff")}</p>
                  ) : <DeliveryEstimateBadge estimate={deliveryEstimate} product={item} compact />}
                </Link>
              ))}
            </div>
          </section>
        )}
      </section>

      {/* Phones and tablets: the price and Add to cart stay on screen, because
          the photo gallery pushes the in-page button well below the fold. */}
      {!isChangingVariant && !comingSoon && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 px-4 pt-2 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.25)] backdrop-blur [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
          {cartMessage && (
            <p role="status" className="mb-2 truncate text-xs font-semibold text-zinc-700">
              {/* The long guest hint stays in the page body; the bar keeps it short. */}
              {cartAdded ? t("detail.addedToCart") : cartMessage}{" "}
              {cartAdded && (
                <Link href="/cart" className="text-red-600 underline">
                  {text("View cart")}
                </Link>
              )}
            </p>
          )}
          {!cartMessage && inCart > 0 && (
            <p className="mb-2 truncate text-xs font-semibold text-emerald-700">
              ✓ {inCart} {text("in your cart")}{" "}
              <Link href="/cart" className="underline">{text("View cart")}</Link>
            </p>
          )}
          <div className="mx-auto flex max-w-7xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-semibold text-zinc-500">
                {quantity > 1 ? `${quantity} × ` : ""}{modelName}
              </p>
              <p className="truncate text-lg font-black leading-tight text-red-600">
                {displayPrice > 0
                  ? formatCurrency(pricing?.lineTotal ?? displayPrice * quantity)
                  : text("Price pending")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void addToCart(product)}
              disabled={product.stock === "Out of Stock" || displayPrice <= 0 || userStatus === "checking" || isAdding}
              className={`min-h-12 shrink-0 rounded-xl px-6 text-sm font-bold text-white transition-colors disabled:bg-zinc-400 ${justAdded ? "bg-emerald-600" : "bg-red-600"}`}
            >
              {isAdding
                ? text("Adding…")
                : justAdded
                  ? `✓ ${text("Added to cart")}`
                  : product.stock === "Out of Stock"
                    ? text("Out of stock")
                    : displayPrice <= 0
                      ? t("detail.pricePending")
                      : t("detail.addToCart")}
            </button>
          </div>
        </div>
      )}
      {addedToast && (
        <div role="status" aria-live="polite" className="order-popup-in fixed inset-x-3 bottom-24 z-[60] rounded-2xl border border-emerald-200 bg-white p-4 shadow-2xl shadow-emerald-900/20 lg:inset-x-auto lg:bottom-auto lg:right-6 lg:top-24 lg:w-96">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-lg font-black text-white" aria-hidden="true">✓</span>
            <div className="min-w-0 flex-1">
              <p className="font-black text-zinc-900">{text("Added to your cart")}</p>
              <p className="mt-0.5 truncate text-sm text-zinc-600">{addedToast.name} × {addedToast.quantity}</p>
              <div className="mt-3 flex gap-2">
                <Link href="/cart" className="rounded-full bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700">{text("View cart")}</Link>
                <button type="button" onClick={() => setAddedToast(null)} className="rounded-full px-3 py-2 text-xs font-semibold text-zinc-500 hover:bg-zinc-100">{text("Keep shopping")}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
