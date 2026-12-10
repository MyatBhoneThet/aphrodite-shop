import { isB2bApproved, withB2bPrice } from "./b2b-pricing";
import { assertSameOriginWrite } from "./request";
import { rejectCompromisedPassword } from "./password-safety";
import { canUseAdminPanel, type StaffPermission } from "./staff-permissions";
import { activePromotion } from "./promotions";
import { createHash, randomUUID } from "node:crypto";
import { codReviewError } from "./cod-verification";
import { orderTracking, trackingLabels, trackingSteps } from "./order-tracking";
import { reviewOrderDeliveryRpc } from "./supabase";
import { productChange, recordAdminAction } from "./admin-audit";
import { requireFreshAuth } from "./mfa";
import { licenceRequired, wholesaleOrderProblem, type WholesaleRules } from "./company";
import { canCancelInstantly } from "./order-help";
import { notifyOrderCustomer, notifyReturnCustomer, notifySupportReply } from "./notifications";
import { getWholesaleRules } from "./wholesale-b2b";
import { LEGACY_B2B_LIST, SHEET_WHOLESALE_LIST, WHOLESALE_PERCENT_LIST, wholesalePriceListName } from "./wholesale-price-lists";
import { isApproximatelyInYangon, isMyanmarCountry, normalizeMyanmarRegion, normalizeYangonTownship } from "./delivery-country";
import { isStorefrontProductAvailable, type Product } from "../data/products";
import { availableProductGrade } from "./product-grades";
import { isSameVariantGroup, productVariant, variantOptions } from "./product-variants";
import { laptopConditionOffers, laptopOfferModel } from "./laptop-offers";
import { CATALOG_BATCH_SIZE } from "./catalog";
import { pcBuildCompatibilityIssues } from "./pc-compatibility";
import {
  checkoutOrderRpc,
  clearCart,
  countCustomers,
  countProducts,
  deleteCartItem,
  deleteProduct,
  deleteRecentlyViewedRows,
  deleteTier,
  deleteWishlistItem,
  deleteProductAlert,
  selectProductAlerts,
  insertProductAlert,
  type ProductAlertRow,
  ensureSupportConversation,
  insertAuditLog,
  insertDeliveryEvent,
  insertPaymentSlip,
  selectPaymentSlipById,
  updateOrderPaymentService,
  customerCancelOrderRpc,
  updateOrderPoNumber,
  selectCompanyDetails,
  uploadPaymentSlipObject,
  createPaymentSlipSignedUrl,
  deactivateInviteCodeService,
  insertInviteCodeService,
  insertRegistrationRequestService,
  redeemInviteCodeService,
  registerUser,
  selectInviteByHashService,
  selectInviteCodesService,
  selectPercentBandsForList,
  type PercentBandRow,
  insertPriceList,
  insertProduct,
  insertReturnEvidence,
  insertOrderHelpCase,
  selectAdminProfiles,
  selectStaffProfiles,
  selectWorkQueueItems,
  upsertWorkQueueItem,
  selectStaffNotes,
  insertStaffNote,
  type QueueSubjectType,
  selectHelpCases,
  selectHelpCaseById,
  updateHelpCaseService,
  insertReturnRequest,
  selectReturnRequestsForCustomer,
  selectReturnRequests,
  selectReturnRequestById,
  updateReturnRequestService,
  insertSupportMessage,
  uploadSupportAttachment,
  createSupportAttachmentSignedUrl,
  selectAdminPresenceService,
  updateAdminPresenceService,
  type AdminPresenceRow,
  setSheetStockBaselines,
  adjustSheetStockBaselines,
  selectOrderAuditEvents,
  insertTier,
  insertWishlistItem,
  insertCartItem,
  insertCartBuildItems,
  loginUser,
  mapProductRow,
  adminCancelOrderRpc,
  advanceReturnWorkflowRpc,
  requireAdmin,
  requireBackoffice,
  requireUserFromRequest,
  requestOrderActionRpc,
  resolveOrderActionRpc,
  selectAuditLog,
  selectB2bPrices,
  selectCart,
  selectOrderById,
  selectReturnEvidenceById,
  selectOrderItemStats,
  selectOrderStats,
  selectOrders,
  selectCustomerProfiles,
  selectPriceListById,
  selectPriceLists,
  selectProductById,
  selectProductsByIds,
  selectAttentionOrdersService,
  selectOrderIdsWithSlipsService,
  countOpenItemReturnsService,
  selectProductByIdService,
  selectDeletedProducts,
  patchProductColumns,
  selectProductBySourceKeyService,
  selectProducts,
  selectProductVariants,
  selectLaptopOfferCandidates,
  selectProductsByIdsService,
  selectProductsService,
  selectProfileByIdService,
  selectProfileByEmailService,
  selectProfilesByIdsService,
  selectRecentlyViewedRows,
  selectSupportConversationByCustomer,
  selectSupportConversationById,
  selectSupportConversations,
  selectSupportMessages,
  selectSalesReportOrders,
  selectTiersAdmin,
  selectTiersForProducts,
  selectWishlist,
  updateCartItem,
  updateOrderStatus,
  updateOrderDeliveryService,
  updatePriceList,
  updateProduct,
  updateCustomerSettingsService,
  updateProfileWholesaleService,
  setProfileRoleService,
  updateStaffPermissionsService,
  deleteAuthUserService,
  updateSupportConversation,
  updateTier,
  updateUserPassword,
  upsertRecentlyViewedProduct,
  uploadReturnEvidenceObject,
  createReturnEvidenceSignedUrl,
  type CodVerificationStatus,
  type DeliveryEventStage,
  type CartItemRow,
  type CustomerSettingsFields,
  type CurrentUser,
  type OrderRow,
  type PaymentCorrectionReason,
  type OrderStatus,
  type PriceListRow,
  type PriceTierRow,
  type Profile,
  type ProductRow,
  type RefundMethod,
  type ReturnPickupMethod,
  type ReturnEvidenceKind,
  type ReturnReasonCode,
  type HelpCaseTopic,
  type HelpCaseStatus,
  type ReturnResolution,
  type ReturnRequestRow,
  type SupportConversationRow,
  type SupportConversationStatus,
  type SupportMessageRow,
  type WishlistItemRow,
} from "./supabase";
import { isOverdue, queueLane, type QueueLane } from "./work-queue";
import {
  makeReceiptNumber,
  sendOrderEmail,
  type OrderProgressEmailStage,
  type ReceiptEmailResult,
} from "./receipt-email";
import {
  sendReturnStatusEmail,
  type ReturnEmailEvent,
} from "./return-email";
import {
  alertBaseline,
  evaluateAlert,
  type AlertKind,
} from "./product-alerts";
import {
  expandPercentBands,
  isTierEffective,
  isWholesaleApproved,
  priceLine,
  type PricingResult,
} from "./pricing";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  serviceUnavailable,
} from "./errors";
import {
  daysLeft,
  deletedSpecs,
  isPurgeDue,
  keptHiddenSpecs,
  purgeDate,
  readDeletedMarker,
  restoredSpecs,
  stockLabel,
  type DeletedMarker,
} from "./deleted-products";
import { withSheetStockLock } from "./sheet-stock-lock";
import { normalizeGallery, productPhotos } from "./product-gallery";
import { addProductThroughSheet, forgetSavedSheet } from "./product-sync";
import { translate } from "./translations";
import { isPrepaidMethod, type PaymentMethod } from "./payment-accounts";
import {
  decrementSheetQuantities,
  hasGoogleSheetsConfig,
  incrementSheetQuantities,
  setSheetProductQuantity,
  deleteSheetProductRows,
  isProductionSheetName,
  readSheetDeductionRecord,
  sheetDeductionRecord,
  type SheetRestockItem,
} from "./google-sheets";

export type { CurrentUser } from "./supabase";

export type CartLine = {
  id?: string;
  product: PublicProduct;
  product_id: number;
  quantity: number;
  build_group_id: string | null;
  build_name: string | null;
  lineTotal: number;
  pricing: PricingResult;
};

export type CartSummary = {
  items: CartLine[];
  subtotal: number;
  total: number;
  totalQuantity: number;
  retailSubtotal: number;
  totalSavings: number;
  wholesale: boolean;
  /** Wholesale only: the smallest order allowed, when one is set. */
  minimumOrder: { minAmount: number; minUnits: number } | null;
  /** Wholesale only: orders must be paid by bank transfer first. */
  prepayRequired: boolean;
};

function cleanQuantity(quantity: unknown) {
  const value = Number(quantity ?? 1);
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}

// Numeric inventory is authoritative. The legacy text is only consulted when
// a row predates the stock_quantity migration (column missing/null), so the
// app degrades safely instead of treating everything as sellable.
function availableStock(row: Pick<ProductRow, "stock" | "stock_quantity">) {
  return (
    row.stock_quantity ??
    (row.stock === "Out of Stock" ? 0 : Number.POSITIVE_INFINITY)
  );
}

// ---------------------------------------------------------------------------
// Product DTOs -- what each viewer is allowed to see.
//
// The legacy wholesale_price and the exact inventory count are admin-only;
// public/API responses never include them. Wholesale customers receive the
// tiers of THEIR assigned price list as a separate field.
// ---------------------------------------------------------------------------

export type PublicTier = { minQuantity: number; unitPrice: number };

export type PublicProduct = Omit<Product, "wholesalePrice" | "stockQuantity"> & {
  wholesalePrice?: number;
  stockQuantity?: number;
  tiers?: PublicTier[];
};

export function productDTO(
  product: Product,
  viewer: CurrentUser | null,
  tiers?: PriceTierRow[],
  inventoryView = false,
  b2bPrice?: number | null
): PublicProduct {
  product = withB2bPrice(product, b2bPrice);
  const { wholesalePrice, stockQuantity, ...publicFields } = product;
  const fields = viewer?.role === "admin"
    ? { ...publicFields, wholesalePrice, stockQuantity }
    : viewer?.role === "staff" ? { ...publicFields, stockQuantity } : publicFields;
  if (inventoryView) return fields;

  const { imageSheetGallery, ...fullSpecs } = product.fullSpecs ?? {};
  const linkedPhotos = isStorefrontProductAvailable(product) ? normalizeGallery(imageSheetGallery) : [];
  const displayProduct = { ...fields, fullSpecs };
  if (linkedPhotos.length) {
    const savedPhotos = productPhotos(product);
    const keepUnitPhotosFirst = availableProductGrade(product) === "clearance-b" && fullSpecs.galleryManagedBy === "admin";
    const gallery = normalizeGallery(keepUnitPhotosFirst ? [...savedPhotos, ...linkedPhotos] : [...linkedPhotos, ...savedPhotos]);
    displayProduct.image = gallery[0].url;
    displayProduct.fullSpecs = { ...fullSpecs, gallery };
  }

  const now = new Date();
  const promo = activePromotion(product.price, product.fullSpecs?.promotion, now);
  const visibleTiers = (tiers ?? [])
    .filter((tier) => isTierEffective(tier, now))
    .sort((a, b) => a.min_quantity - b.min_quantity)
    .map((tier) => ({
      minQuantity: tier.min_quantity,
      unitPrice: promo ? Math.min(tier.unit_price, promo.price) : tier.unit_price,
    }));

  return visibleTiers.length > 0
    ? { ...displayProduct, tiers: visibleTiers }
    : displayProduct;
}

type B2bPrices = Map<number, number> | null;

async function b2bPricesForViewer(viewer: CurrentUser | null, productIds: number[]): Promise<B2bPrices> {
  return viewer?.role === "b2b" && isB2bApproved(viewer.profile)
    ? selectB2bPrices(productIds) : null;
}

function b2bPriceFor(prices: B2bPrices, productId: number) {
  return prices ? prices.get(productId) ?? null : undefined;
}

// ---------------------------------------------------------------------------
// Wholesale pricing context -- the ONLY place entitlement is derived.
// Profile data comes from requireUserFromRequest (a fresh DB read per
// request), never from anything the browser claims.
// ---------------------------------------------------------------------------

export type WholesaleContext = {
  priceList: PriceListRow;
  tiersByProduct: Map<number, PriceTierRow[]>;
  /** "% off retail" bands for this list: list-wide rows plus any per-product
   *  overrides. Empty for lists that still use fixed per-product prices. */
  percentBands: PercentBandRow[];
  /** Minimum order and pay-first rules for wholesale orders. */
  rules: WholesaleRules;
};

export async function wholesaleContext(
  user: CurrentUser | null,
  productIds: number[]
): Promise<WholesaleContext | null> {
  if (!user || !isWholesaleApproved(user.profile)) return null;

  // Optional: hold wholesale prices back until an admin has verified the business licence.
  if (licenceRequired()) {
    const company = await selectCompanyDetails(user.id).catch(() => null);
    if (company?.licence_status !== "verified") return null;
  }

  const priceList = await selectPriceListById(
    user.profile.price_list_id as string,
    user.accessToken
  );

  if (!priceList || !priceList.is_active) return null;

  const tiersByProduct = new Map<number, PriceTierRow[]>();

  const [tiers, percentBands] = await Promise.all([
    productIds.length > 0
      ? selectTiersForProducts(priceList.id, productIds, user.accessToken)
      : Promise.resolve([] as PriceTierRow[]),
    selectPercentBandsForList(priceList.id, productIds, user.accessToken),
  ]);

  for (const tier of tiers) {
    const list = tiersByProduct.get(tier.product_id) ?? [];
    list.push(tier);
    tiersByProduct.set(tier.product_id, list);
  }

  return { priceList, tiersByProduct, percentBands, rules: await getWholesaleRules() };
}

function cartResponse(
  rows: CartItemRow[],
  user: CurrentUser | null,
  context: WholesaleContext | null,
  b2bPrices: B2bPrices = null
): CartSummary {
  const items = rows.flatMap((row) => {
    if (!row.products) return [];

    const product = mapProductRow(row.products);
    const tiers = context?.tiersByProduct.get(product.id) ?? [];
    const b2bPrice = b2bPriceFor(b2bPrices, product.id);
    const pricing = priceLine({
      retailPrice: product.price,
      b2bPrice,
      promotion: product.fullSpecs?.promotion,
      quantity: row.quantity,
      tiers,
      percentBands: context?.percentBands ?? [],
      productId: product.id,
    });
    // The visible tier ladder must show percentage bands too, otherwise a
    // customer on a "% off retail" list would see an empty price table.
    const ladder = context
      ? [
          ...tiers,
          ...expandPercentBands(
            product.price,
            context.percentBands,
            product.id
          ).filter(
            (band) => !tiers.some((t) => t.min_quantity === band.min_quantity)
          ),
        ]
      : tiers;

    return [
      {
        id: row.id,
        product: productDTO(product, user?.role === "admin" ? user : null, ladder, false, b2bPrice),
        product_id: row.product_id,
        quantity: row.quantity,
        build_group_id: row.build_group_id ?? null,
        build_name: row.build_name ?? null,
        lineTotal: pricing.lineTotal,
        pricing,
      },
    ];
  });

  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const retailSubtotal = items.reduce(
    (sum, item) => sum + item.pricing.retailUnitPrice * item.quantity,
    0
  );

  return {
    items,
    subtotal: total,
    total,
    totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
    retailSubtotal,
    totalSavings: items.reduce((sum, item) => sum + item.pricing.savings, 0),
    wholesale: context !== null,
    minimumOrder:
      context && (context.rules.minAmount > 0 || context.rules.minUnits > 0)
        ? { minAmount: context.rules.minAmount, minUnits: context.rules.minUnits }
        : null,
    prepayRequired: Boolean(context?.rules.prepayRequired),
  };
}

function wishlistResponse(rows: WishlistItemRow[], b2bPrices: B2bPrices) {
  return rows.flatMap((row) =>
    row.products
      ? [
          {
            id: row.id,
            product_id: row.product_id,
            product: productDTO(mapProductRow(row.products), null, undefined, false, b2bPriceFor(b2bPrices, row.product_id)),
            created_at: row.created_at,
          },
        ]
      : []
  );
}

function orderResponse(order: OrderRow) {
  return {
    ...order,
    order_items: order.order_items?.map((item) => ({
      ...item,
      product: item.products ? productDTO(mapProductRow(item.products), null) : null,
      products: undefined,
    })),
    delivery_events: [...(order.delivery_events ?? [])].sort(
      (left, right) =>
        new Date(left.happened_at).getTime() - new Date(right.happened_at).getTime()
    ),
    return_evidence: [...(order.return_evidence ?? [])].sort(
      (left, right) =>
        new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
    ),
  };
}

/** Operational order view with all customer contact and location data removed. */
function staffOrderResponse(order: OrderRow) {
  const response = orderResponse(order);
  return {
    ...response,
    shipping_phone: "",
    shipping_address: "",
    shipping_address_line1: null,
    shipping_address_line2: null,
    shipping_city: null,
    shipping_state: null,
    shipping_postal_code: null,
    shipping_country: null,
    delivery_latitude: null,
    delivery_longitude: null,
    delivery_accuracy_m: null,
    delivery_location_captured_at: null,
    return_pickup_address: null,
    cancellation_refund_bank_name: null,
    cancellation_refund_account_name: null,
    cancellation_refund_account_number: null,
    notes: null,
    delivery_events: response.delivery_events.map((event) => ({
      ...event,
      location_label: null,
    })),
    profiles: response.profiles
      ? { ...response.profiles, email: "" }
      : null,
  };
}

function staffReturnRequestResponse(request: ReturnRequestRow) {
  return {
    ...request,
    pickup_address: null,
    refund_bank_name: null,
    refund_account_name: null,
    refund_account_number: null,
    profiles: request.profiles
      ? { ...request.profiles, email: "" }
      : null,
  };
}

export async function authenticate(request: Request) {
  assertSameOriginWrite(request);
  return requireUserFromRequest(request);
}

// For public endpoints that render differently for signed-in viewers
// (e.g. wholesale tiers on product responses). An invalid/expired/missing
// session simply means "anonymous viewer" -- never an error.
export async function authenticateOptional(request: Request) {
  try {
    return await requireUserFromRequest(request);
  } catch {
    return null;
  }
}

function customerSettingsResponse(
  profile: Profile,
  priceListName: string | null
) {
  return {
    email: profile.email,
    full_name: profile.full_name ?? "",
    phone: profile.phone ?? "",
    shipping_address_line1: profile.shipping_address_line1 ?? "",
    shipping_address_line2: profile.shipping_address_line2 ?? "",
    shipping_city: profile.shipping_city ?? "",
    shipping_state: profile.shipping_state ?? "",
    shipping_postal_code: profile.shipping_postal_code ?? "",
    shipping_country: profile.shipping_country ?? "Myanmar",
    preferred_language: profile.preferred_language ?? "en",
    order_updates_enabled: profile.order_updates_enabled ?? true,
    support_updates_enabled: profile.support_updates_enabled ?? true,
    marketing_emails_enabled: profile.marketing_emails_enabled ?? false,
    account: {
      role: profile.role,
      wholesale_status: profile.wholesale_status,
      b2b_status: profile.b2b_status,
      price_list_id: profile.price_list_id,
      price_list_name: priceListName,
    },
  };
}

async function customerPriceListName(user: CurrentUser) {
  if (!user.profile.price_list_id) return null;

  const priceList = await selectPriceListById(
    user.profile.price_list_id,
    user.accessToken
  );

  return priceList ? wholesalePriceListName(priceList.name) : null;
}

function requireCustomerAccount(user: CurrentUser) {
  if (user.role === "admin" || user.role === "staff") {
    throw forbidden("Customer features are not available for back-office accounts.");
  }
}

export async function getCustomerSettings(user: CurrentUser) {
  requireCustomerAccount(user);
  return customerSettingsResponse(
    user.profile,
    await customerPriceListName(user)
  );
}

export async function updateCustomerSettings(
  user: CurrentUser,
  input: {
    full_name: string;
    phone: string;
    shipping_address_line1: string;
    shipping_address_line2: string;
    shipping_city: string;
    shipping_state: string;
    shipping_postal_code: string;
    shipping_country: string;
    preferred_language: "en" | "my";
    order_updates_enabled: boolean;
    support_updates_enabled: boolean;
    marketing_emails_enabled: boolean;
  }
) {
  requireCustomerAccount(user);

  const nullable = (value: string) => value.trim() || null;
  const fields: CustomerSettingsFields = {
    full_name: nullable(input.full_name),
    phone: nullable(input.phone),
    shipping_address_line1: nullable(input.shipping_address_line1),
    shipping_address_line2: nullable(input.shipping_address_line2),
    shipping_city: nullable(input.shipping_city),
    shipping_state: nullable(input.shipping_state),
    shipping_postal_code: nullable(input.shipping_postal_code),
    shipping_country: input.shipping_country.trim(),
    preferred_language: input.preferred_language,
    order_updates_enabled: input.order_updates_enabled,
    support_updates_enabled: input.support_updates_enabled,
    marketing_emails_enabled: input.marketing_emails_enabled,
  };

  try {
    const updated = await updateCustomerSettingsService(user.id, fields);

    if (!updated) throw notFound("Customer profile not found.");

    return customerSettingsResponse(
      updated,
      await customerPriceListName({ ...user, profile: updated })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";

    if (
      message.includes("shipping_address_line1") ||
      message.includes("preferred_language")
    ) {
      throw serviceUnavailable(
        "Customer settings database setup is incomplete. Run supabase/migrations/2026-07-29-customer-settings-recently-viewed.sql in the Supabase SQL Editor."
      );
    }

    throw error;
  }
}

export async function changeCustomerPassword(
  user: CurrentUser,
  currentPassword: string,
  newPassword: string
) {
  requireCustomerAccount(user);

  try {
    await loginUser(user.email, currentPassword);
  } catch {
    throw badRequest("Current password is incorrect.");
  }

  await rejectCompromisedPassword(newPassword);
  try {
    await updateUserPassword(user.accessToken, newPassword);
    return { ok: true };
  } catch {
    throw badRequest(
      "Unable to change the password. Please log in again and retry."
    );
  }
}

export async function getProducts(filters: {
  search?: string | null;
  query?: string | null;
  type?: string | null;
  category?: string | null;
  sourceSheet?: string | null;
  stock?: string | null;
  inStock?: boolean;
  limit?: number | null;
  offset?: number | null;
} = {}) {
  const normalized = {
    search: filters.search ?? filters.query,
    type: filters.type,
    category: filters.category,
    sourceSheet: filters.sourceSheet,
    stock: filters.stock ?? (filters.inStock ? "In Stock" : null),
    limit: filters.limit,
    offset: filters.offset,
  };

  const rows = await selectProducts(normalized);
  return rows.map(mapProductRow);
}

export async function getProductById(id: number) {
  const row = await selectProductById(id);
  return row ? mapProductRow(row) : null;
}

async function getProductByIdService(id: number) {
  const row = await selectProductByIdService(id);
  return row ? mapProductRow(row) : null;
}

export async function getRelatedProducts(product: Product) {
  return (await getProducts({ type: product.type }))
    // Another version of the same model is offered by the version buttons.
    .filter((item) => item.id !== product.id && !isSameVariantGroup(item, product))
    .slice(0, 3);
}

// Viewer-aware product listing: admins get the full record (incl. legacy
// wholesale price + inventory count), approved wholesale customers get their
// own tiers attached, everyone else gets the public shape only.
export async function getProductsForViewer(
  viewer: CurrentUser | null,
  filters: Parameters<typeof getProducts>[0] & { includeUnavailable?: boolean } = {},
  compact = false,
) {
  const maxPageSize = compact ? CATALOG_BATCH_SIZE : undefined;
  const backoffice = canUseAdminPanel(viewer?.role, viewer?.profile?.staff_permissions, "products");
  const select = backoffice ? selectProductsService : selectProducts;
  const products = (await select({
    search: filters.search ?? filters.query,
    type: filters.type,
    category: filters.category,
    sourceSheet: filters.sourceSheet,
    stock: filters.stock ?? (filters.inStock ? "In Stock" : null),
    storefront: !backoffice || !filters.includeUnavailable,
    limit: filters.limit,
    offset: filters.offset,
  }, maxPageSize)).map(mapProductRow);
  const productIds = products.map((product) => product.id);
  const [context, b2bPrices] = await Promise.all([
    wholesaleContext(viewer, productIds),
    b2bPricesForViewer(viewer, productIds),
  ]);

  return products.map((product) =>
    backoffice
      ? productDTO(product, viewer, undefined, filters.includeUnavailable === true)
      : productDTO(product, null, context?.tiersByProduct.get(product.id), false, b2bPriceFor(b2bPrices, product.id))
  );
}

export async function getProductForViewer(
  viewer: CurrentUser | null,
  id: number,
  quantity = 1
) {
  const backoffice = canUseAdminPanel(viewer?.role, viewer?.profile?.staff_permissions, "products");
  let product =
    backoffice
      ? await getProductByIdService(id)
      : await getProductById(id);

  if (!product) return null;

  const replacement = Number(product.fullSpecs?.replacementProductId);
  if (Number.isInteger(replacement) && replacement > 0 && replacement !== id) {
    id = replacement;
    product = backoffice
      ? await getProductByIdService(id) : await getProductById(id);
    if (!product) return null;
  }

  if (!backoffice && !isStorefrontProductAvailable(product)) return null;

  const offerModel = laptopOfferModel(product);
  const variant = productVariant(product);
  const [related, versions, offerRows] = await Promise.all([
    getRelatedProducts(product),
    variant ? selectProductVariants(variant.group) : Promise.resolve([]),
    offerModel ? selectLaptopOfferCandidates(offerModel) : Promise.resolve([]),
  ]);
  const offers = offerRows.map(mapProductRow);
  const offerIds = [...new Set([id, ...offers.map(offer => offer.id)])];
  const [context, b2bPrices] = await Promise.all([
    wholesaleContext(viewer, offerIds),
    b2bPricesForViewer(viewer, [...offerIds, ...related.map(item => item.id), ...versions.map(item => item.id)]),
  ]);
  const tiers = context?.tiersByProduct.get(id) ?? [];
  const b2bPrice = b2bPriceFor(b2bPrices, id);
  const pricing = priceLine({
    retailPrice: product.price,
    b2bPrice,
    promotion: product.fullSpecs?.promotion,
    quantity: cleanQuantity(quantity),
    tiers,
    percentBands: context?.percentBands ?? [],
    productId: id,
  });

  // Percentage bands are part of the visible ladder as well (see cartResponse).
  const ladder = context
    ? [
        ...tiers,
        ...expandPercentBands(product.price, context.percentBands, id).filter(
          (band) => !tiers.some((t) => t.min_quantity === band.min_quantity)
        ),
      ]
    : tiers;

  return {
    product:
      viewer?.role === "admin" || viewer?.role === "staff"
        ? productDTO(product, viewer)
        : productDTO(product, null, ladder, false, b2bPrice),
    pricing,
    wholesale: context !== null,
    relatedProducts: related.map(item => productDTO(item, null, undefined, false, b2bPriceFor(b2bPrices, item.id))),
    // Versions of the same model the customer can switch between (256 GB /
    // 512 GB). Each is its own product with its own stock.
    variants: variantOptions(versions.map(item => withB2bPrice(mapProductRow(item), b2bPriceFor(b2bPrices, item.id)))),
    conditionOffers: laptopConditionOffers(product, offers, (offer) => priceLine({
      retailPrice: offer.price,
      b2bPrice: b2bPriceFor(b2bPrices, offer.id),
      promotion: offer.fullSpecs?.promotion,
      quantity: 1,
      tiers: context?.tiersByProduct.get(offer.id) ?? [],
      percentBands: context?.percentBands ?? [],
      productId: offer.id,
    }).unitPrice),
  };
}

function mapRecentlyViewedError(error: unknown) {
  const message = error instanceof Error ? error.message : "";

  if (
    message.includes("recently_viewed_products") &&
    (message.includes("schema cache") ||
      message.includes("does not exist") ||
      message.includes("Could not find"))
  ) {
    return serviceUnavailable(
      "Recently viewed database setup is incomplete. Run supabase/migrations/2026-07-29-customer-settings-recently-viewed.sql in the Supabase SQL Editor."
    );
  }

  return error instanceof Error
    ? error
    : new Error("Unable to load recently viewed products.");
}

export async function getRecentlyViewedProducts(user: CurrentUser) {
  requireCustomerAccount(user);

  try {
    const history = await selectRecentlyViewedRows(user.id, 8);
    const productIds = history.map((row) => row.product_id);
    const rows = await selectProductsByIdsService(productIds);
    const productsById = new Map(
      rows.map((row) => [row.id, mapProductRow(row)])
    );
    const [context, b2bPrices] = await Promise.all([
      wholesaleContext(user, productIds),
      b2bPricesForViewer(user, productIds),
    ]);

    return history.flatMap((entry) => {
      const product = productsById.get(entry.product_id);

      return product && isStorefrontProductAvailable(product)
        ? [
            {
              viewed_at: entry.viewed_at,
              product: productDTO(
                product,
                null,
                context?.tiersByProduct.get(product.id),
                false,
                b2bPriceFor(b2bPrices, product.id)
              ),
            },
          ]
        : [];
    });
  } catch (error) {
    throw mapRecentlyViewedError(error);
  }
}

export async function recordRecentlyViewedProduct(
  user: CurrentUser,
  productId: number
) {
  requireCustomerAccount(user);

  try {
    const product = await selectProductByIdService(productId);

    if (!product) throw notFound("Product not found.");

    await upsertRecentlyViewedProduct(user.id, productId);
    return getRecentlyViewedProducts(user);
  } catch (error) {
    throw mapRecentlyViewedError(error);
  }
}

export async function clearRecentlyViewedProducts(user: CurrentUser) {
  requireCustomerAccount(user);

  try {
    await deleteRecentlyViewedRows(user.id);
    return { ok: true };
  } catch (error) {
    throw mapRecentlyViewedError(error);
  }
}

// Admin "what would this customer type pay?" preview. Uses the exact same
// priceLine() logic as the storefront and checkout.
export async function adminPricePreview(
  user: CurrentUser,
  params: { productId: number; quantity: number; priceListId?: string | null }
) {
  requireBackoffice(user, "pricing");

  const productRow = await selectProductById(params.productId);

  if (!productRow) {
    throw notFound("Product not found.");
  }

  let tiers: PriceTierRow[] = [];
  let percentBands: PercentBandRow[] = [];
  const pricingReadToken = user.role === "staff" ? undefined : user.accessToken;

  if (params.priceListId) {
    const priceList = await selectPriceListById(params.priceListId, pricingReadToken);

    if (!priceList) {
      throw notFound("Price list not found.");
    }

    // Mirror production behavior: an inactive list never discounts.
    if (priceList.is_active) {
      [tiers, percentBands] = await Promise.all([
        selectTiersForProducts(priceList.id, [params.productId], pricingReadToken),
        selectPercentBandsForList(priceList.id, [params.productId], pricingReadToken),
      ]);
    }
  }

  return priceLine({
    retailPrice: productRow.price,
    promotion: productRow.full_specs?.promotion,
    quantity: cleanQuantity(params.quantity),
    tiers,
    percentBands,
    productId: params.productId,
  });
}

export async function createProduct(user: CurrentUser, product: Partial<Product>) {
  requireAdmin(user);
  const row = hasGoogleSheetsConfig()
    ? await createSheetProduct(product)
    : await insertProduct(product);
  await recordAdminAction({
    actorId: user.id,
    action: "product.create",
    targetType: "product",
    targetId: row.id,
    next: { name: row.name, brand: row.brand, price: row.price },
  });
  return mapProductRow(row);
}

/**
 * With the Google Sheet connected, a new product is a new sheet row: the sync
 * then creates it on the website, exactly like a row typed into the sheet.
 * Photos and the legacy wholesale price are website-only and are added after.
 */
async function createSheetProduct(product: Partial<Product>) {
  const sheet = isProductionSheetName(product.sourceSheet)
    ? product.sourceSheet
    : product.type === "laptop"
      ? "Laptops"
      : "Accessories";
  const { sourceKey } = await addProductThroughSheet({
    sheet,
    name: product.name ?? "",
    brand: product.brand ?? "",
    category: product.category ?? sheet,
    price: product.price ?? 0,
    stockQuantity:
      product.stock === "Out of Stock" ? 0 : Math.max(0, product.stockQuantity ?? 0),
    specs: product.specs,
    fullSpecs: product.fullSpecs,
  });

  const synced = await selectProductBySourceKeyService(sourceKey);
  if (!synced) {
    throw serviceUnavailable(
      "The product was added to the Google Sheet, but it is not on the website yet. Click Sync Products to finish."
    );
  }

  const gallery = normalizeGallery(product.fullSpecs?.gallery);
  const extras: Partial<Product> = {
    ...(gallery.length
      ? {
          image: gallery[0].url,
          fullSpecs: { ...synced.full_specs, gallery, galleryManagedBy: "admin" },
        }
      : {}),
    ...(product.wholesalePrice !== undefined ? { wholesalePrice: product.wholesalePrice } : {}),
    ...(product.model3D ? { model3D: product.model3D } : {}),
  };

  return Object.keys(extras).length
    ? (await updateProduct(synced.id, extras)) ?? synced
    : synced;
}

export type AdminStockSheetUpdate = {
  sheet: string;
  cells: { row: number; from: number; to: number }[];
  sheetQuantityBefore: number;
  sheetQuantityAfter: number;
  /** Set when the stock was saved but a follow-up step did not finish. */
  warning: string | null;
};

export async function patchProduct(
  user: CurrentUser,
  id: number,
  product: Partial<Product>
) {
  requireBackoffice(user, "products");
  let editableProduct = { ...product };
  if (user.role === "staff") {
    // Staff keep the shelves honest, they do not set prices: only the stock
    // fields get through, whatever else the form sent along.
    editableProduct = {
      ...(product.stock !== undefined ? { stock: product.stock } : {}),
      ...(product.stockQuantity !== undefined ? { stockQuantity: product.stockQuantity } : {}),
    };
    if (Object.keys(editableProduct).length === 0) {
      throw forbidden("Staff can change stock only. Ask an administrator to change prices or product details.");
    }
  }

  // A stock change for a sheet product writes the sheet, the product and the
  // sync baseline, so it takes turns with the product sync (sheet-stock-lock.ts).
  return typeof editableProduct.stockQuantity === "number" && hasGoogleSheetsConfig()
    ? withSheetStockLock(() => saveProduct(user, id, editableProduct))
    : saveProduct(user, id, editableProduct);
}

async function saveProduct(user: CurrentUser, id: number, product: Partial<Product>) {
  let sheetStock: AdminStockSheetUpdate | null = null;
  let sheetSourceKey: string | null = null;
  let previousWebsiteQuantity = 0;
  const before = await selectProductByIdService(id).catch(() => null);

  // Stock for products that come from the Google Sheet belongs to the sheet:
  // the sync caps website stock at the sheet, so a number saved only here
  // would be undone. Write the sheet first, and save nothing if that fails.
  if (typeof product.stockQuantity === "number" && hasGoogleSheetsConfig()) {
    const existing = await selectProductByIdService(id);
    if (!existing) return null;

    const target = Math.max(0, Math.floor(product.stockQuantity));
    previousWebsiteQuantity = existing.stock_quantity ?? 0;

    // Saving other fields re-sends the unchanged quantity; only a real change
    // touches the sheet.
    if (existing.source_key && previousWebsiteQuantity !== target) {
      sheetSourceKey = existing.source_key;
      let result: Awaited<ReturnType<typeof setSheetProductQuantity>>;

      try {
        result = await setSheetProductQuantity(existing.source_key, target);
      } catch (error) {
        console.error("[products] stock write to the Google Sheet failed", {
          product_id: id,
          error: error instanceof Error ? error.message : String(error),
        });
        throw serviceUnavailable(
          "The new stock could not be written to the Google Sheet, so nothing was saved. Please try again."
        );
      }

      if (result.status === "not_in_sheet") {
        throw conflict(
          "This product is no longer in the Google Sheet, so its stock cannot be changed here. Add it back to the sheet, or change other fields without changing the stock."
        );
      }

      sheetStock = {
        sheet: result.sheet,
        cells: result.cells,
        sheetQuantityBefore: result.sheetQuantityBefore,
        sheetQuantityAfter: result.sheetQuantityAfter,
        warning: null,
      };
    }
  }

  // If this save fails after the sheet write, the sync baseline is untouched,
  // so the next sync applies the sheet's change and the website catches up.
  const row = await updateProduct(id, product);
  if (!row) return null;

  if (sheetStock && sheetSourceKey) {
    try {
      // The sheet now holds exactly this number. Record it as the sync
      // baseline so the next sync sees no change instead of applying it again.
      await setSheetStockBaselines([
        { sourceKey: sheetSourceKey, sheetQuantity: sheetStock.sheetQuantityAfter },
      ]);
    } catch (error) {
      console.error("[products] sheet sync baseline update failed", {
        product_id: id,
        error: error instanceof Error ? error.message : String(error),
      });
      sheetStock.warning =
        "Saved and written to the Google Sheet, but the sync record could not be updated. Check this product's stock after the next Sync Products.";
    }

    await insertAuditLog({
      actor_id: user.id,
      action: "product.stock.sheet_write",
      target_type: "product",
      target_id: String(id),
      previous_data: {
        website_quantity: previousWebsiteQuantity,
        sheet_quantity: sheetStock.sheetQuantityBefore,
      },
      new_data: {
        quantity: sheetStock.sheetQuantityAfter,
        sheet: sheetStock.sheet,
        cells: sheetStock.cells,
      },
    }).catch((error) => {
      console.error("[products] could not record the sheet stock write", {
        product_id: id,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  const change = productChange(before as Record<string, unknown> | null, product as Record<string, unknown>);
  if (Object.keys(change.next).length) {
    await recordAdminAction({
      actorId: user.id,
      action: "product.update",
      targetType: "product",
      targetId: id,
      previous: change.previous ? { name: before?.name, ...change.previous } : { name: before?.name },
      next: change.next,
    });
  }

  return { product: mapProductRow(row), sheetStock };
}

/** Old orders keep pointing at their products, so a product that has orders cannot lose its row. */
async function tryDeleteProductRow(id: number): Promise<"deleted" | "has_orders"> {
  try {
    await deleteProduct(id);
    return "deleted";
  } catch (error) {
    if (error instanceof Error && /order_items|foreign key/i.test(error.message)) {
      return "has_orders";
    }
    throw error;
  }
}

/**
 * Deleting a product moves it to "Recently deleted" for 30 days instead of
 * removing it. Its database row and its Google Sheet row both stay, so a wrong
 * delete is one click to undo. The scheduled sync erases it once the 30 days
 * are up (purgeExpiredDeletedProducts). It is hidden at once: the archive mark
 * already keeps it out of every list and the stock is 0, so it cannot be bought.
 */
export async function removeProduct(user: CurrentUser, id: number) {
  requireAdmin(user);
  requireFreshAuth(user);
  const before = await selectProductByIdService(id).catch(() => null);
  if (!before) throw notFound("Product not found.");
  if (readDeletedMarker(before.full_specs)) {
    throw conflict("This product is already in Recently deleted.");
  }

  const marker: DeletedMarker = {
    at: new Date().toISOString(),
    by: user.id,
    stock: before.stock,
    stock_quantity: Math.max(0, before.stock_quantity ?? 0),
    was_archived: Boolean((before.full_specs as Record<string, unknown> | null)?.archived),
  };

  await patchProductColumns(id, {
    stock: "Out of Stock",
    stock_quantity: 0,
    full_specs: deletedSpecs(before.full_specs, marker),
  });

  const restorableUntil = purgeDate(marker).toISOString();
  await recordAdminAction({
    actorId: user.id,
    action: "product.delete",
    targetType: "product",
    targetId: id,
    previous: { name: before.name, price: before.price },
    next: { recoverable_until: restorableUntil },
  });

  return { deletedAt: marker.at, restorableUntil };
}

/** The "Recently deleted" list, with how many days each product has left. */
export async function listDeletedProducts(user: CurrentUser, now = new Date()) {
  requireAdmin(user);
  const rows = await selectDeletedProducts();

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    brand: row.brand,
    category: row.category,
    image: row.image,
    price: row.price,
    source_sheet: row.source_sheet,
    stock_quantity: row.deleted.stock_quantity,
    deleted_at: row.deleted.at,
    days_left: daysLeft(row.deleted, now),
    restorable_until: purgeDate(row.deleted).toISOString(),
  }));
}

/** Puts a deleted product back on the shop with the stock it had. */
export async function restoreProduct(user: CurrentUser, id: number) {
  requireAdmin(user);
  const row = await selectProductByIdService(id).catch(() => null);
  const marker = readDeletedMarker(row?.full_specs);
  if (!row || !marker) throw notFound("That product is not in Recently deleted.");

  await patchProductColumns(id, {
    stock: stockLabel(marker.stock_quantity),
    stock_quantity: marker.stock_quantity,
    full_specs: restoredSpecs(row.full_specs, marker),
  });

  await recordAdminAction({
    actorId: user.id,
    action: "product.restore",
    targetType: "product",
    targetId: id,
    previous: { name: row.name },
    next: { stock_quantity: marker.stock_quantity },
  });

  return { id, name: row.name };
}

/**
 * Erases a product for good: its row and its row in the Google Sheet (or the
 * next sync would bring it back). A product that already has orders keeps its
 * row, hidden, so the order history still reads correctly.
 */
async function eraseProductForever(
  id: number,
  row: Awaited<ReturnType<typeof selectProductByIdService>>,
  actorId: string | null
) {
  const sourceKey = row?.source_key;

  const eraseRow = async () => {
    const outcome = await tryDeleteProductRow(id);
    if (outcome === "has_orders" && row) {
      await patchProductColumns(id, { full_specs: keptHiddenSpecs(row.full_specs) });
    }
    return outcome;
  };

  let outcome: "deleted" | "has_orders";
  let sheetRows: Awaited<ReturnType<typeof deleteSheetProductRows>> | null = null;

  if (sourceKey && hasGoogleSheetsConfig()) {
    const result = await withSheetStockLock(async () => {
      const done = await eraseRow();
      try {
        const deleted = await deleteSheetProductRows(sourceKey);
        forgetSavedSheet();
        return { done, deleted };
      } catch (error) {
        console.error("[products] sheet row delete failed", {
          product_id: id,
          error: error instanceof Error ? error.message : String(error),
        });
        throw serviceUnavailable(
          "The product was erased from the website, but its row could not be deleted from the Google Sheet. Delete the row in the sheet, or the next sync will add the product again."
        );
      }
    });
    outcome = result.done;
    sheetRows = result.deleted;
  } else {
    outcome = await eraseRow();
  }

  if (actorId) {
    await recordAdminAction({
      actorId,
      action: "product.erase",
      targetType: "product",
      targetId: id,
      previous: { name: row?.name ?? null, price: row?.price ?? null },
      next: {
        kept_hidden_for_orders: outcome === "has_orders",
        ...(sheetRows?.status === "deleted"
          ? { sheet: sheetRows.sheet, deleted_rows: sheetRows.rows.join(", ") }
          : {}),
      },
    });
  }

  return { outcome, sheetRows };
}

/** "Delete forever" from the Recently deleted list. */
export async function eraseDeletedProduct(user: CurrentUser, id: number) {
  requireAdmin(user);
  requireFreshAuth(user);
  const row = await selectProductByIdService(id).catch(() => null);
  if (!row || !readDeletedMarker(row.full_specs)) {
    throw notFound("That product is not in Recently deleted.");
  }
  return eraseProductForever(id, row, user.id);
}

/**
 * Erases products that have been in Recently deleted for 30 days. Runs on the
 * scheduled sync call; never throws, and does a few per run so it cannot hold
 * up the sheet lock for long.
 */
export async function purgeExpiredDeletedProducts(now = new Date(), limit = 10) {
  let erased = 0;

  try {
    const due = (await selectDeletedProducts()).filter((row) => isPurgeDue(row.deleted, now)).slice(0, limit);

    for (const item of due) {
      try {
        const row = await selectProductByIdService(item.id);
        await eraseProductForever(item.id, row, item.deleted.by);
        erased += 1;
      } catch (error) {
        console.error("[products] could not erase an expired deleted product", {
          product_id: item.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } catch (error) {
    console.error("[products] could not read Recently deleted", error instanceof Error ? error.message : error);
  }

  return erased;
}

export async function getCart(user: CurrentUser) {
  const rows = await selectCart(user.id, user.accessToken);
  const productIds = rows.map((row) => row.product_id);
  const [context, b2bPrices] = await Promise.all([
    wholesaleContext(user, productIds),
    b2bPricesForViewer(user, productIds),
  ]);
  return cartResponse(rows, user, context, b2bPrices);
}

/**
 * Prices a signed-out visitor's browser cart.
 *
 * Same line shape as the real cart so the cart page renders both with one
 * code path, but: retail prices only (wholesale needs an account), public
 * product columns only, and nothing is stored. Ids are `guest-<productId>`.
 */
export async function getGuestCart(
  lines: { productId: number; quantity: number }[]
): Promise<CartSummary> {
  const quantityById = new Map<number, number>();
  for (const line of lines.slice(0, 30)) {
    quantityById.set(
      line.productId,
      Math.min(9_999, (quantityById.get(line.productId) ?? 0) + cleanQuantity(line.quantity))
    );
  }

  const products = await selectProductsByIds([...quantityById.keys()]);
  const now = new Date().toISOString();
  const rows: CartItemRow[] = products.map((product) => ({
    id: `guest-${product.id}`,
    user_id: "guest",
    product_id: product.id,
    quantity: quantityById.get(product.id) ?? 1,
    build_group_id: null,
    build_name: null,
    created_at: now,
    updated_at: now,
    products: product,
  }));

  return cartResponse(rows, null, null);
}

export async function addCartItem(
  user: CurrentUser,
  productId: number,
  quantity: unknown = 1
) {
  if (!Number.isFinite(productId) || productId <= 0) {
    throw badRequest("Invalid product.");
  }

  const productRow = await selectProductByIdService(productId);

  if (!productRow) {
    throw notFound("Product not found.");
  }

  const b2bPrices = await b2bPricesForViewer(user, [productId]);
  const unitPrice = b2bPriceFor(b2bPrices, productId) ?? productRow.price;
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw badRequest("This product is awaiting a confirmed MMK price. Please contact support.");
  }

  const available = availableStock(productRow);

  if (available <= 0) {
    throw badRequest("This product is currently out of stock.");
  }

  const rows = await selectCart(user.id, user.accessToken);
  const regularRow = rows.find(
    (row) => row.product_id === productId && !row.build_group_id
  );
  const addedQuantity = cleanQuantity(quantity);
  const requestedQuantity = (regularRow?.quantity ?? 0) + addedQuantity;
  const totalRequestedQuantity = rows
    .filter((row) => row.product_id === productId)
    .reduce((sum, row) => sum + row.quantity, 0) + addedQuantity;

  if (totalRequestedQuantity > available) {
    throw badRequest(
      `Only ${available} unit(s) of ${productRow.name} available.`
    );
  }

  if (regularRow) {
    await updateCartItem(user.id, regularRow.id, requestedQuantity, user.accessToken);
  } else {
    await insertCartItem(user.id, productId, requestedQuantity, user.accessToken);
  }

  return getCart(user);
}

export type ReorderSkipReason = "out_of_stock" | "price_pending" | "unavailable" | "in_cart";

export type ReorderResult = {
  /** Lines that went into the cart (quantity may be less than the order had). */
  added: { product_id: number; name: string; quantity: number; requested: number }[];
  skipped: { product_id: number; name: string; reason: ReorderSkipReason }[];
  cart: CartSummary;
};

/**
 * "Buy again": puts what a delivered order contained back into the cart.
 *
 * The order is read as the signed-in owner (never from the browser), and every
 * line is re-checked against today's price and stock -- an item that sold out
 * or lost its price is skipped and named, and a line is trimmed to what is
 * still available instead of failing the whole thing. Prices are today's, not
 * the old order's, and wholesale rules apply as they do for any cart.
 */
export async function reorderToCart(user: CurrentUser, orderId: string): Promise<ReorderResult> {
  requireCustomerAccount(user);

  const order = await selectOrderById(user, orderId);
  if (!order || order.user_id !== user.id) throw notFound("Order not found.");
  if (order.status !== "delivered") {
    throw badRequest("You can buy these items again once the order has been delivered.");
  }

  const wanted = new Map<number, number>();
  for (const item of order.order_items ?? []) {
    if (!Number.isInteger(item.product_id) || item.product_id <= 0) continue;
    wanted.set(item.product_id, Math.min(9_999, (wanted.get(item.product_id) ?? 0) + Math.max(1, item.quantity)));
  }
  if (wanted.size === 0) throw badRequest("This order has no items to buy again.");

  const [products, cartRows, b2bPrices] = await Promise.all([
    selectProductsByIdsService([...wanted.keys()]),
    selectCart(user.id, user.accessToken),
    b2bPricesForViewer(user, [...wanted.keys()]),
  ]);
  const productById = new Map(products.map((product) => [product.id, product]));
  const added: ReorderResult["added"] = [];
  const skipped: ReorderResult["skipped"] = [];
  // Names come from what the customer bought, so a product that has since been
  // removed can still be named in the "could not add" list.
  const orderedName = new Map(
    (order.order_items ?? []).map((item) => [item.product_id, item.products?.name ?? `Product #${item.product_id}`])
  );

  for (const [productId, requested] of wanted) {
    const product = productById.get(productId);
    const name = product?.name ?? orderedName.get(productId) ?? `Product #${productId}`;

    if (!product) {
      skipped.push({ product_id: productId, name, reason: "unavailable" });
      continue;
    }
    const unitPrice = b2bPriceFor(b2bPrices, productId) ?? product.price;
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      skipped.push({ product_id: productId, name, reason: "price_pending" });
      continue;
    }

    const available = availableStock(product);
    if (available <= 0) {
      skipped.push({ product_id: productId, name, reason: "out_of_stock" });
      continue;
    }

    const inCart = cartRows
      .filter((row) => row.product_id === productId)
      .reduce((sum, row) => sum + row.quantity, 0);
    const room = Number.isFinite(available) ? available - inCart : requested;
    const quantity = Math.min(requested, room);

    if (quantity <= 0) {
      skipped.push({ product_id: productId, name, reason: "in_cart" });
      continue;
    }

    try {
      await addCartItem(user, productId, quantity);
      added.push({ product_id: productId, name, quantity, requested });
    } catch {
      skipped.push({ product_id: productId, name, reason: "unavailable" });
    }
  }

  return { added, skipped, cart: await getCart(user) };
}

/** Adds the same quantity of every selected PC component after validating the
 * complete build first, so a known stock problem cannot create a partial
 * internet-cafe build in the cart. */
export async function addPcBuildToCart(
  user: CurrentUser,
  productIds: number[],
  quantity: number,
  buildName: string
) {
  const uniqueProductIds = [...new Set(productIds)];
  const requestedBuilds = cleanQuantity(quantity);
  const [products, cartRows, b2bPrices] = await Promise.all([
    selectProductsByIdsService(uniqueProductIds),
    selectCart(user.id, user.accessToken),
    b2bPricesForViewer(user, uniqueProductIds),
  ]);
  const productById = new Map(products.map((product) => [product.id, product]));
  const cartQuantityByProduct = new Map<number, number>();
  for (const row of cartRows) {
    cartQuantityByProduct.set(
      row.product_id,
      (cartQuantityByProduct.get(row.product_id) ?? 0) + row.quantity
    );
  }

  for (const productId of uniqueProductIds) {
    const product = productById.get(productId);
    if (!product) throw notFound("A selected PC component is no longer available.");
    const unitPrice = b2bPriceFor(b2bPrices, productId) ?? product.price;
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw badRequest(`${product.name} is awaiting a confirmed MMK price.`);
    }
    const requestedQuantity = (cartQuantityByProduct.get(productId) ?? 0) + requestedBuilds;
    const available = availableStock(product);
    if (requestedQuantity > available) {
      throw badRequest(
        `Only ${available} unit(s) of ${product.name} available; ${requestedBuilds} complete PC builds cannot be added.`
      );
    }
  }

  const compatibilityIssues = pcBuildCompatibilityIssues(products.map(mapProductRow));
  if (compatibilityIssues.length > 0) {
    throw badRequest(compatibilityIssues[0]);
  }

  const build = { id: randomUUID(), name: buildName.trim() || "My custom PC build" };
  await insertCartBuildItems(
    user.id,
    uniqueProductIds,
    requestedBuilds,
    user.accessToken,
    build
  );

  return getCart(user);
}

export async function changeCartItem(
  user: CurrentUser,
  id: string,
  quantity: unknown
) {
  const requestedQuantity = cleanQuantity(quantity);
  const rows = await selectCart(user.id, user.accessToken);
  const row = rows.find((item) => item.id === id);

  if (!row) {
    throw notFound("Cart item not found.");
  }

  const product = await selectProductByIdService(row.product_id);

  if (!product) {
    throw notFound("Product not found.");
  }

  const otherQuantity = rows
    .filter((item) => item.product_id === row.product_id && item.id !== row.id)
    .reduce((sum, item) => sum + item.quantity, 0);
  if (requestedQuantity + otherQuantity > availableStock(product)) {
    throw badRequest(
      `Only ${availableStock(product)} unit(s) of ${product.name} available.`
    );
  }

  await updateCartItem(user.id, id, requestedQuantity, user.accessToken);
  return getCart(user);
}

export async function changeCartBuild(
  user: CurrentUser,
  buildGroupId: string,
  quantity: unknown
) {
  const requestedQuantity = cleanQuantity(quantity);
  const rows = await selectCart(user.id, user.accessToken);
  const buildRows = rows.filter((row) => row.build_group_id === buildGroupId);
  if (buildRows.length === 0) throw notFound("PC build not found in cart.");

  const products = await selectProductsByIdsService(buildRows.map((row) => row.product_id));
  const productById = new Map(products.map((product) => [product.id, product]));
  for (const row of buildRows) {
    const product = productById.get(row.product_id);
    if (!product) throw notFound("A PC build component is no longer available.");
    const outsideBuild = rows
      .filter((item) => item.product_id === row.product_id && item.build_group_id !== buildGroupId)
      .reduce((sum, item) => sum + item.quantity, 0);
    if (requestedQuantity + outsideBuild > availableStock(product)) {
      throw badRequest(`Only ${availableStock(product)} unit(s) of ${product.name} available.`);
    }
  }

  await Promise.all(buildRows.map((row) =>
    updateCartItem(user.id, row.id, requestedQuantity, user.accessToken)
  ));
  return getCart(user);
}

export async function removeCartBuild(user: CurrentUser, buildGroupId: string) {
  const rows = await selectCart(user.id, user.accessToken);
  const buildRows = rows.filter((row) => row.build_group_id === buildGroupId);
  if (buildRows.length === 0) throw notFound("PC build not found in cart.");
  await Promise.all(buildRows.map((row) => deleteCartItem(user.id, row.id, user.accessToken)));
  return getCart(user);
}

export async function removeCartItem(user: CurrentUser, id: string) {
  await deleteCartItem(user.id, id, user.accessToken);
  return getCart(user);
}

export async function clearUserCart(user: CurrentUser) {
  await clearCart(user.id, user.accessToken);
  return getCart(user);
}

export async function getWishlist(user: CurrentUser) {
  const rows = await selectWishlist(user.id, user.accessToken);
  return wishlistResponse(rows, await b2bPricesForViewer(user, rows.map(row => row.product_id)));
}

export async function addWishlistItem(user: CurrentUser, productId: number) {
  if (!Number.isFinite(productId) || productId <= 0) {
    throw badRequest("Invalid product.");
  }

  const product = await selectProductById(productId);

  if (!product) {
    throw notFound("Product not found.");
  }

  const rows = await selectWishlist(user.id, user.accessToken);
  const alreadyWishlisted = rows.some((row) => row.product_id === productId);

  if (alreadyWishlisted) {
    throw conflict("Already wishlisted.");
  }

  await insertWishlistItem(user.id, productId, user.accessToken);
  return getWishlist(user);
}

export async function removeWishlistItem(user: CurrentUser, id: string) {
  await deleteWishlistItem(user.id, id, user.accessToken);
  return getWishlist(user);
}

// ---------------------------------------------------------------------------
// Back-in-stock and price-drop alerts
// ---------------------------------------------------------------------------

/**
 * Alerts carry their live status, worked out by comparing the baseline stored
 * when the customer started following with the product's current row. The
 * storefront therefore never has to poll. The same comparison is used by the
 * catalogue synchronization job to send opted-in email notifications.
 */
function productAlertResponse(rows: ProductAlertRow[], b2bPrices: B2bPrices) {
  return rows.flatMap((row) => {
    if (!row.products) return [];

    const product = withB2bPrice(mapProductRow(row.products), b2bPriceFor(b2bPrices, row.product_id));
    const alert = {
      id: row.id,
      product_id: row.product_id,
      kind: row.kind,
      baseline_price: row.baseline_price,
      baseline_stock:
        row.baseline_stock === "In Stock"
          ? ("In Stock" as const)
          : ("Out of Stock" as const),
      target_price: row.target_price,
      created_at: row.created_at,
    };

    return [
      {
        ...alert,
        product: productDTO(product, null),
        status: evaluateAlert(alert, product),
      },
    ];
  });
}

export async function getProductAlerts(user: CurrentUser) {
  const rows = await selectProductAlerts(user.id);
  return productAlertResponse(rows, await b2bPricesForViewer(user, rows.map(row => row.product_id)));
}

export async function addProductAlert(
  user: CurrentUser,
  input: { product_id: number; kind: AlertKind; target_price?: number }
) {
  const product = await selectProductById(input.product_id);

  if (!product) {
    throw notFound("Product not found.");
  }

  const prices = await b2bPricesForViewer(user, [product.id]);
  const mapped = withB2bPrice(mapProductRow(product), b2bPriceFor(prices, product.id));

  // Following something already in stock would be an alert that can never
  // fire; say so rather than storing a dead row.
  if (input.kind === "back_in_stock" && mapped.stock === "In Stock") {
    throw badRequest("This product is already in stock.");
  }

  const baseline = alertBaseline(mapped);

  await insertProductAlert({
    userId: user.id,
    productId: input.product_id,
    kind: input.kind,
    baselinePrice: baseline.baseline_price,
    baselineStock: baseline.baseline_stock,
    targetPrice: input.target_price ?? null,
  });

  return getProductAlerts(user);
}

export async function removeProductAlert(user: CurrentUser, id: string) {
  await deleteProductAlert(user.id, id);
  return getProductAlerts(user);
}

export async function getOrders(
  user: CurrentUser,
  pagination: { limit?: number | null; offset?: number | null } = {}
) {
  if (user.role === "staff") requireBackoffice(user, "orders");
  const orders = await selectOrders(user, pagination);

  if (user.role === "staff") return orders.map(staffOrderResponse);
  if (user.role !== "admin") return orders.map(orderResponse);

  // Some older Supabase installations allow admins to read orders but do not
  // allow the nested profiles embed. The order then arrives with `profiles:
  // null`, even though the customer's login profile has an email. Hydrate only
  // those missing profiles through the service-role helper after the caller
  // has already been authenticated as an administrator.
  const missingProfileIds = orders
    .filter((order) => !order.profiles?.email)
    .map((order) => order.user_id);
  const [profiles, itemReturns] = await Promise.all([
    selectProfilesByIdsService(missingProfileIds),
    selectReturnRequests(),
  ]);
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const returnsByOrder = new Map<string, ReturnRequestRow[]>();

  for (const request of itemReturns) {
    const requests = returnsByOrder.get(request.order_id) ?? [];
    requests.push(request);
    returnsByOrder.set(request.order_id, requests);
  }

  return orders.map((order) => ({
    ...orderResponse({
      ...order,
      profiles: order.profiles?.email
        ? order.profiles
        : profileById.get(order.user_id) ?? order.profiles,
    }),
    // Modern per-item returns do not change the legacy order-level
    // return_request_status column. Include them explicitly so the admin table
    // never says "None" while a real customer request is waiting in the queue.
    item_return_requests: returnsByOrder.get(order.id) ?? [],
  }));
}

export async function getOrder(user: CurrentUser, id: string) {
  if (user.role === "staff") requireBackoffice(user, "orders");
  const order = await selectOrderById(user, id);
  return order
    ? user.role === "staff"
      ? staffOrderResponse(order)
      : orderResponse(order)
    : null;
}

// Checkout is authoritative: the user's profile, wholesale entitlement,
// price list, tiers, and inventory are all re-read here (the `user` argument
// comes from requireUserFromRequest, which loads the profile fresh from the
// database for every request). The browser contributes shipping details and,
// optionally, the total it last displayed -- never a price.
export async function createOrder(
  user: CurrentUser,
  body: {
    shipping_name?: string;
    shipping_phone?: string;
    shipping_address?: string;
    shipping_address_line1?: string;
    shipping_address_line2?: string | null;
    shipping_city?: string;
    shipping_state?: string;
    shipping_postal_code?: string;
    shipping_country?: string;
    payment_method?: PaymentMethod;
    payment_account?: "kbz" | "aya" | "mmqr" | null;
    notes?: string | null;
    /** Wholesale buyers' own purchase-order reference. */
    po_number?: string | null;
    cod_confirmation?: true;
    cod_contact_confirmation?: true;
    delivery_location_consent?: boolean;
    delivery_location?: {
      latitude: number;
      longitude: number;
      accuracy_m: number | null;
      captured_at: string;
    } | null;
    /** The total the client last saw. Used ONLY to detect price drift
     *  between the cart view and checkout; never to set prices. */
    expected_total?: number;
    selected_cart_item_ids?: string[];
  }
) {
  const shippingAddressLine1 =
    body.shipping_address_line1?.trim() || body.shipping_address?.trim() || "";
  const shippingAddressLine2 = body.shipping_address_line2?.trim() || null;
  const rawShippingCity = body.shipping_city?.trim() || "";
  const shippingCity = normalizeYangonTownship(rawShippingCity) || (rawShippingCity.toLowerCase() === "yangon" ? "Yangon" : "");
  const shippingState = normalizeMyanmarRegion(body.shipping_state);
  const shippingPostalCode = body.shipping_postal_code?.trim() || "";
  if (!isMyanmarCountry(body.shipping_country) || shippingState !== "Yangon" || (!body.shipping_address && !shippingCity)) {
    throw badRequest("We currently deliver in Yangon only. Select a Yangon township and enter the recipient’s complete address.");
  }
  const shippingCountry = "Myanmar";
  if (body.delivery_location && (!body.delivery_location_consent || !isApproximatelyInYangon(body.delivery_location.latitude, body.delivery_location.longitude))) {
    throw badRequest("A delivery pin needs your consent and must be in Yangon Region.");
  }
  const shippingAddress =
    body.shipping_address?.trim() ||
    [
      shippingAddressLine1,
      shippingAddressLine2,
      shippingCity,
      shippingState,
      shippingPostalCode,
      shippingCountry,
    ]
      .filter(Boolean)
      .join(", ");

  if (!body.shipping_name || !body.shipping_phone || !shippingAddress) {
    throw badRequest("Shipping name, phone, and address are required.");
  }

  const cart = await selectCart(user.id, user.accessToken);

  if (cart.length === 0) {
    throw badRequest("Cart is empty.");
  }

  const selectedIds = new Set(body.selected_cart_item_ids ?? cart.map((row) => row.id));
  const selectedCart = cart.filter((row) => selectedIds.has(row.id));
  if (selectedCart.length !== selectedIds.size || selectedCart.length === 0) {
    throw conflict("Your cart selection changed. Return to your cart and select the items again.");
  }

  const quantityByProduct = new Map<number, number>();
  for (const row of selectedCart) {
    quantityByProduct.set(
      row.product_id,
      (quantityByProduct.get(row.product_id) ?? 0) + row.quantity
    );
  }
  const selectedProducts = [...quantityByProduct.keys()];
  const productRows = await selectProductsByIdsService(selectedProducts);
  const productsById = new Map(productRows.map((row) => [row.id, row]));

  const [context, b2bPrices] = await Promise.all([
    wholesaleContext(user, selectedProducts),
    b2bPricesForViewer(user, selectedProducts),
  ]);

  const lines = selectedProducts.map((productId) => {
    const quantity = quantityByProduct.get(productId) ?? 0;
    const product = productsById.get(productId);

    if (!product) {
      throw badRequest("Cart contains an unavailable product.");
    }

    const b2bPrice = b2bPriceFor(b2bPrices, productId);
    const unitPrice = b2bPrice ?? product.price;
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw badRequest(`${product.name} is awaiting a confirmed MMK price. Remove it from the cart or contact support.`);
    }

    const available = availableStock(product);

    if (available < quantity) {
      throw badRequest(
        available <= 0
          ? `${product.name} is currently out of stock.`
          : `Only ${available} unit(s) of ${product.name} available.`
      );
    }

    const pricing = priceLine({
      retailPrice: product.price,
      b2bPrice,
      promotion: product.full_specs?.promotion,
      quantity,
      tiers: context?.tiersByProduct.get(productId) ?? [],
      percentBands: context?.percentBands ?? [],
      productId,
    });

    return {
      product_id: productId,
      quantity,
      unit_price: pricing.unitPrice,
      retail_unit_price: pricing.retailUnitPrice,
      price_list_id: pricing.priceListId,
      tier_id: pricing.tierId,
      tier_min_quantity: pricing.tierMinQuantity,
    };
  });

  const totalAmount = lines.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );

  if (body.expected_total !== undefined && body.expected_total !== totalAmount) {
    throw conflict(
      "Prices were updated while you were checking out. Please review your cart and try again."
    );
  }

  // Bank transfer and MMQR are paid before delivery: the order waits for a
  // transfer slip that an admin verifies (see verifyOrderPayment).
  const paymentMethod: PaymentMethod = body.payment_method ?? "cash_on_delivery";
  const prepaid = isPrepaidMethod(paymentMethod);

  // Wholesale terms: a minimum order, and (by default) pay by bank transfer first.
  if (context) {
    const problem = wholesaleOrderProblem(context.rules, {
      total: totalAmount,
      units: lines.reduce((sum, line) => sum + line.quantity, 0),
      paymentMethod,
    });
    if (problem) throw badRequest(problem);
  }

  // Single transaction: order + items + inventory deduction + cart clear all
  // succeed or all roll back (see checkout_order in supabase/schema.sql).
  let result: Awaited<ReturnType<typeof checkoutOrderRpc>>;

  try {
    result = await checkoutOrderRpc({
      user_id: user.id,
      shipping_name: body.shipping_name,
      shipping_phone: body.shipping_phone,
      shipping_address: shippingAddress,
      shipping_address_line1: shippingAddressLine1,
      shipping_address_line2: shippingAddressLine2,
      shipping_city: shippingCity,
      shipping_state: shippingState,
      shipping_postal_code: shippingPostalCode,
      shipping_country: shippingCountry,
      payment_method: paymentMethod,
      notes: body.notes ?? null,
      cart_item_ids: [...selectedIds],
      lines,
    });
  } catch (error) {
    throw mapCheckoutError(error, selectedCart);
  }

  // The buyer's purchase-order number is only for wholesale accounts. The order
  // is already committed, so a failure here is logged, never reported as a failed checkout.
  if (context && body.po_number) {
    await updateOrderPoNumber(result.order_id, body.po_number).catch((error) =>
      console.error("[orders] could not save the PO number", { order_id: result.order_id, error: error instanceof Error ? error.message : String(error) })
    );
  }

  // Geolocation is optional and collected only after an explicit checkout
  // action. It helps a courier find the address; it is not identity proof and
  // is never used as the sole COD approval signal.
  try {
    const location =
      body.delivery_location_consent && body.delivery_location
        ? body.delivery_location
        : null;
    await updateOrderDeliveryService(result.order_id, {
      cod_verification_status: "pending",
      delivery_location_consent: Boolean(location),
      delivery_latitude: location?.latitude ?? null,
      delivery_longitude: location?.longitude ?? null,
      delivery_accuracy_m: location?.accuracy_m != null ? Math.round(location.accuracy_m) : null,
      delivery_location_captured_at: location?.captured_at ?? null,
      delivery_last_event_at: new Date().toISOString(),
      delivery_status_detail: prepaid
        ? "Order received; waiting for your transfer slip and payment check."
        : location
          ? "Order received; customer-selected delivery pin supplied. COD verification is pending."
          : "Order received; confirm the written address by phone. No delivery pin supplied. COD verification is pending.",
    });
    if (prepaid && body.payment_account) {
      await updateOrderPaymentService(result.order_id, {
        payment_account: body.payment_account,
      });
    }
    await insertDeliveryEvent({
      order_id: result.order_id,
      stage: "order_placed",
      title: "Order received",
      description: prepaid
        ? "Upload your transfer slip so we can check your payment."
        : "Your cash-on-delivery order is waiting for verification.",
      created_by: user.id,
    });
  } catch (error) {
    // Do not create a duplicate order by reporting checkout failure after the
    // transaction already committed. The migration/setup guide explains how
    // to enable these optional tracking fields.
    console.error("[orders] delivery metadata setup is incomplete", {
      order_id: result.order_id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // The order is committed; mirror the deduction into the production
  // workbook's quantity cells. Best-effort only — the workbook may be
  // temporarily unreachable, and the admin sheet sync reconciles later.
  if (hasGoogleSheetsConfig()) {
    const sheetItems = lines.flatMap((line) => {
      const sourceKey = productsById.get(line.product_id)?.source_key;
      const units = result.allocations?.find(allocation => allocation.product_id === line.product_id)?.units;
      return sourceKey ? [{ sourceKey, quantity: line.quantity, units }] : [];
    });

    if (sheetItems.length > 0) {
      // The sheet write and its baseline must not interleave with a product
      // sync, or the sale is subtracted twice; see sheet-stock-lock.ts.
      await withSheetStockLock(async () => {
        try {
          const updates = await decrementSheetQuantities(sheetItems);

          // Only rows we actually wrote advance the baseline. Anything left
          // unwritten stays behind, so the next import re-reconciles it.
          await setSheetStockBaselines(
            updates
              .filter((update) => update.cells.length > 0)
              .map((update) => ({
                sourceKey: update.sourceKey,
                sheetQuantity: update.sheetQuantityAfter,
              }))
          );

          // Remember exactly what reached the workbook, so cancelling this order
          // later puts the same units back into the same rows -- and nothing if
          // this write never landed.
          const deduction = sheetDeductionRecord(updates);
          if (deduction.items.length > 0) {
            await recordOrderSheetEvent(
              user.id,
              result.order_id,
              SHEET_STOCK_DEDUCTED,
              deduction
            );
          }

          const shortfalls = updates.filter((update) => update.shortfall > 0);
          if (shortfalls.length > 0) {
            console.warn(
              "[orders] workbook quantities were already lower than the storefront's",
              { order_id: result.order_id, shortfalls }
            );
          }
        } catch (error) {
          // The order stands and the database inventory is correct; the workbook
          // is now stale. Record it so an admin can see the divergence instead of
          // it living only in server logs.
          console.error("[orders] sheet quantity write-back failed", {
            order_id: result.order_id,
            error: error instanceof Error ? error.message : String(error),
          });

          await insertAuditLog({
            actor_id: user.id,
            action: "sheet_write_back_failed",
            target_type: "order",
            target_id: result.order_id,
            new_data: {
              items: sheetItems,
              error: error instanceof Error ? error.message : String(error),
            },
          }).catch(() => undefined);
        }
      });
    }
  }

  const order = await selectOrderById(user, result.order_id);

  return order
    ? orderResponse(order)
    : orderResponse({
        id: result.order_id,
        user_id: user.id,
        status: "pending",
        total_amount: totalAmount,
        shipping_name: body.shipping_name,
        shipping_phone: body.shipping_phone,
        shipping_address: shippingAddress,
        shipping_address_line1: shippingAddressLine1,
        shipping_address_line2: shippingAddressLine2,
        shipping_city: shippingCity,
        shipping_state: shippingState,
        shipping_postal_code: shippingPostalCode,
        shipping_country: shippingCountry,
        payment_method: "cash_on_delivery",
        payment_status: "unpaid",
        cod_verification_status: "pending",
        cod_verification_method: null,
        cod_verified_at: null,
        delivery_latitude: body.delivery_location?.latitude ?? null,
        delivery_longitude: body.delivery_location?.longitude ?? null,
        delivery_accuracy_m: body.delivery_location?.accuracy_m ?? null,
        delivery_location_consent: Boolean(body.delivery_location_consent),
        delivery_location_captured_at: body.delivery_location?.captured_at ?? null,
        courier_name: null,
        delivery_tracking_number: null,
        estimated_delivery_at: null,
        delivery_status_detail: "Order received; COD verification is pending.",
        delivery_last_event_at: new Date().toISOString(),
        cancellation_request_status: "none",
        cancellation_reason: null,
        cancellation_requested_at: null,
        cancellation_resolved_at: null,
        return_request_status: "none",
        return_reason: null,
        return_requested_at: null,
        return_resolved_at: null,
        admin_order_note: null,
        notes: body.notes ?? null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        order_items: [],
      });
}

function mapCheckoutError(error: unknown, cart: CartItemRow[]) {
  if (error instanceof Error && error.message.includes("COD_OPEN_LIMIT")) {
    return conflict("You already have 3 pending COD orders. Contact support or cancel an accidental duplicate before placing another.");
  }
  const message = error instanceof Error ? error.message : "";

  if (
    message.includes("Could not find the function public.checkout_order") ||
    (message.includes("checkout_order") && message.includes("schema cache"))
  ) {
    return serviceUnavailable(
      "Checkout database setup is incomplete. Run supabase/migrations/2026-07-28-cod-order-lifecycle.sql in the Supabase SQL Editor, then try again."
    );
  }

  if (message.includes("CART_EMPTY")) {
    return badRequest("Cart is empty.");
  }

  if (message.includes("CART_CHANGED")) {
    return conflict(
      "Your cart changed while checking out. Please review it and try again."
    );
  }

  const stockMatch = message.match(/INSUFFICIENT_STOCK:(\d+):(\d+)/);

  if (stockMatch) {
    const productId = Number(stockMatch[1]);
    const available = Number(stockMatch[2]);
    const name =
      cart.find((row) => row.product_id === productId)?.products?.name ??
      `Product #${productId}`;

    return conflict(
      available <= 0
        ? `${name} sold out while you were checking out.`
        : `Only ${available} unit(s) of ${name} are left. Please adjust the quantity.`
    );
  }

  if (message.includes("PRODUCT_NOT_FOUND")) {
    return badRequest("Cart contains an unavailable product.");
  }

  return error instanceof Error ? error : new Error("Checkout failed.");
}

// ---------------------------------------------------------------------------
// Wholesale administration. Wholesale accounts are provisioned by an
// administrator only (no self-service application flow): the customer
// registers a normal account, an admin grants it wholesale access, and from
// then on the customer logs in exactly like everyone else -- the only
// difference is tier pricing on multi-unit purchases. Every mutation runs
// requireAdmin() first and is recorded in audit_log with the acting admin.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// One-time wholesale registration codes
// ---------------------------------------------------------------------------

// Unambiguous alphabet: no O/0, I/1, so a code read over the phone or copied
// off a printed slip cannot be mistyped into a different valid code.
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function hashInviteCode(plain: string) {
  return createHash("sha256").update(plain.trim().toUpperCase()).digest("hex");
}

function generateInviteCode() {
  const bytes = randomUUID().replace(/-/g, "");
  let code = "";

  for (let i = 0; i < 12; i += 1) {
    code += INVITE_ALPHABET[parseInt(bytes[i], 16) % INVITE_ALPHABET.length];
  }

  // APH-XXXX-XXXX-XXXX
  return `APH-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
}

export async function adminListInviteCodes(user: CurrentUser) {
  requireAdmin(user);
  return selectInviteCodesService();
}

export async function adminCreateInviteCode(
  user: CurrentUser,
  input: {
    label?: string;
    price_list_id?: string;
    max_uses?: number;
    expires_in_days?: number;
  }
) {
  requireAdmin(user);

  let priceListId = input.price_list_id ?? null;

  if (priceListId) {
    const priceList = await selectPriceListById(priceListId, user.accessToken);
    if (!priceList) throw notFound("Price list not found.");
    if (!priceList.is_active || priceList.name === LEGACY_B2B_LIST) throw badRequest("Choose an active wholesale price list.");
  } else {
    // Always store a list, so redemption never has to guess later.
    priceListId = await resolveDefaultPriceListId(user);
  }

  const plain = generateInviteCode();
  const expiresAt = input.expires_in_days
    ? new Date(Date.now() + input.expires_in_days * 86_400_000).toISOString()
    : null;

  const invite = await insertInviteCodeService({
    code_hash: hashInviteCode(plain),
    code_hint: plain.slice(-4),
    label: input.label?.trim() || null,
    price_list_id: priceListId,
    max_uses: input.max_uses ?? 1,
    expires_at: expiresAt,
    created_by: user.id,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "wholesale.invite.create",
    target_type: "wholesale_invite_code",
    target_id: invite.id,
    new_data: {
      label: invite.label,
      price_list_id: invite.price_list_id,
      max_uses: invite.max_uses,
      expires_at: invite.expires_at,
    },
  });

  // The plain code is returned exactly once; only its hash is stored.
  // The hash never leaves the server, not even to an admin screen.
  const safeInvite: Partial<typeof invite> = { ...invite };
  delete safeInvite.code_hash;

  return { code: plain, invite: safeInvite };
}

export async function adminDeactivateInviteCode(user: CurrentUser, id: string) {
  requireAdmin(user);

  const invite = await deactivateInviteCodeService(id);

  if (!invite) throw notFound("Registration code not found.");

  await insertAuditLog({
    actor_id: user.id,
    action: "wholesale.invite.deactivate",
    target_type: "wholesale_invite_code",
    target_id: id,
    new_data: { is_active: false },
  });

  // The hash never leaves the server, not even to an admin screen.
  const safeInvite: Partial<typeof invite> = { ...invite };
  delete safeInvite.code_hash;

  return safeInvite;
}

/**
 * Wholesale self-registration.
 *
 * The client never sends a role. A valid one-time code is the ONLY way to get
 * wholesale pricing, and the code is what stands in for the admin's business
 * check -- so redeeming it also sets business_verified_at, which
 * isWholesaleApproved() requires.
 *
 * Order matters: the code is validated first (so a wrong code does not leave a
 * half-made account behind), the account is created next, and the code is
 * consumed last through an atomic UPDATE ... WHERE use_count < max_uses, so two
 * people racing for the final use cannot both succeed.
 */
export async function registerWholesaleAccount(input: {
  email: string;
  password: string;
  full_name?: string;
  invite_code: string;
  business_name: string;
  contact_person?: string;
  phone?: string;
}) {
  const codeHash = hashInviteCode(input.invite_code);
  const candidate = await selectInviteByHashService(codeHash);

  const unusable =
    !candidate ||
    !candidate.is_active ||
    candidate.use_count >= candidate.max_uses ||
    (candidate.expires_at && new Date(candidate.expires_at) <= new Date());

  if (unusable) {
    throw badRequest(
      "That registration code is not valid, has expired, or has already been used. Ask Aphrodite for a new code."
    );
  }

  const result = await registerUser({
    email: input.email,
    password: input.password,
    fullName: input.full_name,
  });

  const invite = await redeemInviteCodeService(codeHash);

  if (!invite) {
    // Somebody else took the last use between the check and here. The account
    // exists as an ordinary retail account; it is never silently upgraded.
    throw conflict(
      "That registration code was just used by someone else. Your account was created as a personal account — ask Aphrodite for a new code to upgrade it."
    );
  }

  const profile = await updateProfileWholesaleService(result.user.id, {
    role: "wholesale",
    wholesale_status: "approved",
    price_list_id: invite.price_list_id,
    business_name: input.business_name.trim(),
    business_verified_at: new Date().toISOString(),
  });

  await insertRegistrationRequestService({
    user_id: result.user.id,
    invite_id: invite.id,
  });

  await insertAuditLog({
    actor_id: result.user.id,
    action: "wholesale.invite.redeem",
    target_type: "wholesale_invite_code",
    target_id: invite.id,
    new_data: {
      user_id: result.user.id,
      business_name: input.business_name.trim(),
      price_list_id: invite.price_list_id,
    },
  });

  return {
    profile,
    user: profile,
    requiresEmailVerification: result.requiresEmailVerification,
  };
}

export async function adminListWholesaleAccounts(
  user: CurrentUser,
  filters: { search?: string | null; wholesaleOnly?: boolean } = {}
) {
  requireBackoffice(user, "wholesale");
  return selectCustomerProfiles(filters);
}

function staffAccount(profile: Profile) {
  const { id, email, full_name, created_at, staff_permissions } = profile;
  return { id, email, full_name, created_at, staff_permissions };
}

function handleStaffPermissionWriteError(error: unknown): never {
  if (error instanceof Error && error.message.includes("profiles_staff_permissions_check")) {
    throw serviceUnavailable("Apply the expand_staff_work_areas database migration before saving these permissions.");
  }
  throw error;
}

export async function adminListStaff(user: CurrentUser) {
  requireAdmin(user);
  return (await selectStaffProfiles()).map(staffAccount);
}

export async function adminGrantStaff(user: CurrentUser, email: string, permissions?: StaffPermission[]) {
  requireAdmin(user);
  requireFreshAuth(user);
  const normalizedEmail = email.trim().toLowerCase();
  const profile = await selectProfileByEmailService(normalizedEmail);
  if (!profile) throw notFound("No account exists with that email address.");
  if (profile.role === "admin") throw conflict("Administrators already have full access.");
  if (profile.role === "staff") throw conflict("This account already has staff access. Edit its permissions below.");

  const updated = permissions === undefined
    ? await setProfileRoleService(profile.id, "staff")
    : await setProfileRoleService(profile.id, "staff", permissions).catch(handleStaffPermissionWriteError);
  if (!updated) throw notFound("Account not found.");
  await insertAuditLog({
    actor_id: user.id,
    action: "staff.grant",
    target_type: "profile",
    target_id: profile.id,
    previous_data: { role: profile.role },
    new_data: { role: "staff", staff_permissions: permissions ?? null },
  });
  return staffAccount(updated);
}

export async function adminSetStaffPermissions(user: CurrentUser, staffId: string, permissions: StaffPermission[]) {
  requireAdmin(user);
  requireFreshAuth(user);
  const updated = await updateStaffPermissionsService(user.id, staffId, permissions).catch(handleStaffPermissionWriteError);
  if (!updated) throw notFound("Staff account not found.");
  return staffAccount(updated);
}

export async function adminDeleteStaff(user: CurrentUser, staffId: string) {
  requireAdmin(user);
  requireFreshAuth(user);
  if (staffId === user.id) throw conflict("You cannot delete your own account.");
  const profile = await selectProfileByIdService(staffId);
  if (!profile || profile.role !== "staff") throw notFound("Staff account not found.");

  await deleteAuthUserService(staffId);
  await insertAuditLog({
    actor_id: user.id,
    action: "staff.delete",
    target_type: "profile",
    target_id: staffId,
    previous_data: { role: "staff", email: profile.email },
    new_data: null,
  });
}

async function resolveDefaultPriceListId(user: CurrentUser) {
  const lists = (await selectPriceLists(user.accessToken)).filter(list => list.name !== LEGACY_B2B_LIST);
  const standard =
    lists.find(
      (list) => list.name === WHOLESALE_PERCENT_LIST && list.is_active
    ) ??
    lists.find((list) => list.name === SHEET_WHOLESALE_LIST && list.is_active) ??
    lists.find((list) => list.name === "Standard Wholesale" && list.is_active) ??
    lists.find((list) => list.is_active);

  if (!standard) {
    throw badRequest(
      "No active price list exists. Create one before granting wholesale access."
    );
  }

  return standard.id;
}

export async function adminUpdateWholesaleAccount(
  user: CurrentUser,
  targetUserId: string,
  update:
    | { action: "grant"; price_list_id?: string | null; business_name: string; business_review_note: string; business_verified: true }
    | { action: "revoke" }
    | { action: "suspend" }
    | { action: "reactivate" }
    | { action: "assign_price_list"; price_list_id: string }
) {
  requireAdmin(user);

  const profile = await selectProfileByIdService(targetUserId);

  if (!profile) {
    throw notFound("Customer not found.");
  }

  if (profile.role === "b2b" || profile.role === "staff") {
    throw conflict("This account must be a retail or wholesale customer to change wholesale access.");
  }

  if (update.action === "grant") {
    if (!update.business_verified || update.business_name.trim().length < 2 || update.business_review_note.trim().length < 10) {
      throw badRequest("Verify the business name, business contact and reseller purpose before granting wholesale access.");
    }
    // Four-eyes guard: an admin must not grant wholesale to their own
    // account, and admin accounts stay admin accounts.
    if (targetUserId === user.id) {
      throw forbidden("You cannot grant wholesale access to your own account.");
    }

    if (profile.role === "admin") {
      throw conflict("Admin accounts cannot be converted to wholesale.");
    }

    if (profile.wholesale_status !== "not_applied" && profile.business_verified_at) {
      throw conflict("This account already has wholesale access.");
    }

    let priceListId = update.price_list_id ?? null;

    if (priceListId) {
      const priceList = await selectPriceListById(priceListId, user.accessToken);

      if (!priceList) {
        throw notFound("Price list not found.");
      }
      if (!priceList.is_active || priceList.name === LEGACY_B2B_LIST) throw badRequest("Choose an active wholesale price list.");
    } else {
      priceListId = await resolveDefaultPriceListId(user);
    }

    const updated = await updateProfileWholesaleService(targetUserId, {
      role: "wholesale",
      wholesale_status: "approved",
      price_list_id: priceListId,
      business_name: update.business_name.trim(),
      business_verified_at: new Date().toISOString(),
    });

    await insertAuditLog({
      actor_id: user.id,
      action: "wholesale.account.grant",
      target_type: "profile",
      target_id: targetUserId,
      previous_data: {
        role: profile.role,
        wholesale_status: profile.wholesale_status,
        price_list_id: profile.price_list_id,
      },
      new_data: {
        role: "wholesale",
        wholesale_status: "approved",
        price_list_id: priceListId,
        business_name: update.business_name.trim(),
        business_review_note: update.business_review_note.trim(),
      },
    });

    return updated;
  }

  if (update.action === "revoke") {
    if (profile.wholesale_status === "not_applied") {
      throw conflict("This account has no wholesale access to revoke.");
    }

    const updated = await updateProfileWholesaleService(targetUserId, {
      role: profile.role === "admin" ? "admin" : "normal",
      wholesale_status: "not_applied",
      price_list_id: null,
      business_verified_at: null,
    });

    await insertAuditLog({
      actor_id: user.id,
      action: "wholesale.account.revoke",
      target_type: "profile",
      target_id: targetUserId,
      previous_data: {
        role: profile.role,
        wholesale_status: profile.wholesale_status,
        price_list_id: profile.price_list_id,
      },
      new_data: {
        role: "normal",
        wholesale_status: "not_applied",
        price_list_id: null,
      },
    });

    return updated;
  }

  if (update.action === "suspend") {
    if (profile.wholesale_status !== "approved") {
      throw conflict("Only an approved wholesale account can be suspended.");
    }

    const updated = await updateProfileWholesaleService(targetUserId, {
      wholesale_status: "suspended",
    });

    await insertAuditLog({
      actor_id: user.id,
      action: "wholesale.account.suspend",
      target_type: "profile",
      target_id: targetUserId,
      previous_data: { wholesale_status: profile.wholesale_status },
      new_data: { wholesale_status: "suspended" },
    });

    return updated;
  }

  if (update.action === "reactivate") {
    if (!profile.business_verified_at) throw conflict("Verify this business again before reactivating wholesale access.");
    if (profile.wholesale_status !== "suspended") {
      throw conflict("Only a suspended wholesale account can be reactivated.");
    }

    const updated = await updateProfileWholesaleService(targetUserId, {
      wholesale_status: "approved",
    });

    await insertAuditLog({
      actor_id: user.id,
      action: "wholesale.account.reactivate",
      target_type: "profile",
      target_id: targetUserId,
      previous_data: { wholesale_status: profile.wholesale_status },
      new_data: { wholesale_status: "approved" },
    });

    return updated;
  }

  const priceList = await selectPriceListById(
    update.price_list_id,
    user.accessToken
  );

  if (!priceList) {
    throw notFound("Price list not found.");
  }

  if (priceList.name === LEGACY_B2B_LIST) throw badRequest("Choose a wholesale price list.");

  const updated = await updateProfileWholesaleService(targetUserId, {
    price_list_id: update.price_list_id,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "wholesale.account.assign_price_list",
    target_type: "profile",
    target_id: targetUserId,
    previous_data: { price_list_id: profile.price_list_id },
    new_data: { price_list_id: update.price_list_id },
  });

  return updated;
}

// ---------------------------------------------------------------------------
// Price list + tier administration
// ---------------------------------------------------------------------------

export async function adminListPriceLists(user: CurrentUser) {
  requireBackoffice(user, "pricing");
  return selectPriceLists(user.role === "staff" ? undefined : user.accessToken);
}

export async function adminCreatePriceList(
  user: CurrentUser,
  input: { name: string; description?: string | null; is_active?: boolean }
) {
  requireAdmin(user);

  let created;

  try {
    created = await insertPriceList(
      {
        name: input.name,
        description: input.description ?? null,
        is_active: input.is_active ?? true,
      },
      user.accessToken
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes("duplicate key")) {
      throw conflict("A price list with this name already exists.");
    }

    throw error;
  }

  await insertAuditLog({
    actor_id: user.id,
    action: "price_list.create",
    target_type: "price_list",
    target_id: created.id,
    new_data: { name: created.name, is_active: created.is_active },
  });

  return created;
}

export async function adminUpdatePriceList(
  user: CurrentUser,
  id: string,
  fields: { name?: string; description?: string | null; is_active?: boolean }
) {
  requireAdmin(user);

  const previous = await selectPriceListById(id, user.accessToken);

  if (!previous) {
    throw notFound("Price list not found.");
  }

  const updated = await updatePriceList(id, fields, user.accessToken);

  await insertAuditLog({
    actor_id: user.id,
    action: "price_list.update",
    target_type: "price_list",
    target_id: id,
    previous_data: {
      name: previous.name,
      description: previous.description,
      is_active: previous.is_active,
    },
    new_data: fields,
  });

  return updated;
}

export async function adminListTiers(
  user: CurrentUser,
  filters: { priceListId?: string | null; productId?: number | null }
) {
  requireBackoffice(user, "pricing");
  return selectTiersAdmin(filters, user.role === "staff" ? undefined : user.accessToken);
}

export type TierAdminInput = {
  price_list_id: string;
  product_id: number;
  min_quantity: number;
  unit_price: number;
  is_active?: boolean;
  effective_from?: string | null;
  effective_to?: string | null;
};

function validateTierDates(from?: string | null, to?: string | null) {
  if (from && to && new Date(to) <= new Date(from)) {
    throw badRequest("The effective end date must be after the start date.");
  }
}

export async function adminCreateTier(user: CurrentUser, input: TierAdminInput) {
  requireAdmin(user);
  validateTierDates(input.effective_from, input.effective_to);

  const [product, priceList] = await Promise.all([
    selectProductById(input.product_id),
    selectPriceListById(input.price_list_id, user.accessToken),
  ]);

  if (!product) throw notFound("Product not found.");
  if (!priceList) throw notFound("Price list not found.");

  let created;

  try {
    created = await insertTier(
      {
        price_list_id: input.price_list_id,
        product_id: input.product_id,
        min_quantity: input.min_quantity,
        unit_price: input.unit_price,
        is_active: input.is_active ?? true,
        effective_from: input.effective_from ?? null,
        effective_to: input.effective_to ?? null,
      },
      user.accessToken
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes("duplicate key")) {
      throw conflict(
        "A tier with this minimum quantity already exists for this product and price list."
      );
    }

    throw error;
  }

  await insertAuditLog({
    actor_id: user.id,
    action: "tier.create",
    target_type: "product_price_tier",
    target_id: created.id,
    new_data: {
      price_list_id: created.price_list_id,
      product_id: created.product_id,
      min_quantity: created.min_quantity,
      unit_price: created.unit_price,
    },
  });

  return created;
}

export async function adminUpdateTier(
  user: CurrentUser,
  id: string,
  fields: Partial<Omit<TierAdminInput, "price_list_id" | "product_id">>
) {
  requireAdmin(user);

  const existing = (await selectTiersAdmin({}, user.accessToken)).find(
    (tier) => tier.id === id
  );

  if (!existing) {
    throw notFound("Tier not found.");
  }

  validateTierDates(
    fields.effective_from !== undefined ? fields.effective_from : existing.effective_from,
    fields.effective_to !== undefined ? fields.effective_to : existing.effective_to
  );

  let updated;

  try {
    updated = await updateTier(id, fields, user.accessToken);
  } catch (error) {
    if (error instanceof Error && error.message.includes("duplicate key")) {
      throw conflict(
        "A tier with this minimum quantity already exists for this product and price list."
      );
    }

    throw error;
  }

  await insertAuditLog({
    actor_id: user.id,
    action: "tier.update",
    target_type: "product_price_tier",
    target_id: id,
    previous_data: {
      min_quantity: existing.min_quantity,
      unit_price: existing.unit_price,
      is_active: existing.is_active,
      effective_from: existing.effective_from,
      effective_to: existing.effective_to,
    },
    new_data: fields,
  });

  return updated;
}

export async function adminDeleteTier(user: CurrentUser, id: string) {
  requireAdmin(user);

  const existing = (await selectTiersAdmin({}, user.accessToken)).find(
    (tier) => tier.id === id
  );

  if (!existing) {
    throw notFound("Tier not found.");
  }

  await deleteTier(id, user.accessToken);

  await insertAuditLog({
    actor_id: user.id,
    action: "tier.delete",
    target_type: "product_price_tier",
    target_id: id,
    previous_data: {
      price_list_id: existing.price_list_id,
      product_id: existing.product_id,
      min_quantity: existing.min_quantity,
      unit_price: existing.unit_price,
    },
  });
}

export async function adminAuditLog(user: CurrentUser, limit = 100) {
  requireAdmin(user);
  return selectAuditLog(limit, user.accessToken);
}

/**
 * Admins write order rows under their own token (and the table's policies);
 * staff have no write rights of their own, so the server writes for them with
 * the service role -- but only for the fulfilment steps allowed below.
 */
function orderWriteToken(user: CurrentUser) {
  return user.role === "staff" ? null : user.accessToken;
}

/** Saves the courier name, tracking number and ETA. Admins and staff (it is part of handing a parcel over). */
export async function saveCourierDetails(
  user: CurrentUser,
  id: string,
  input: { courier_name: string; tracking_number: string; estimated_delivery_at?: string | null }
) {
  requireBackoffice(user, "orders");
  const existing = await selectOrderById(user, id);
  if (!existing) return null;
  if (existing.status === "cancelled" || existing.status === "returned") {
    throw conflict("Courier details cannot be changed for a closed order.");
  }

  await updateOrderDeliveryService(id, {
    courier_name: input.courier_name,
    delivery_tracking_number: input.tracking_number,
    ...(input.estimated_delivery_at !== undefined ? { estimated_delivery_at: input.estimated_delivery_at } : {}),
  });
  await recordAdminAction({
    actorId: user.id,
    action: "order.courier.update",
    targetType: "order",
    targetId: id,
    previous: { courier: existing.courier_name ?? null, tracking: existing.delivery_tracking_number ?? null },
    next: { courier: input.courier_name, tracking: input.tracking_number },
  });

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

/** Staff may pack, hand over, deliver and report failed attempts. Approving the order (COD / payment check) stays with admins. */
const STAFF_STATUS_TARGETS = new Set<OrderStatus>(["shipped", "delivered"]);

export async function patchOrderStatus(
  user: CurrentUser,
  id: string,
  status: Extract<OrderStatus, "pending" | "confirmed" | "shipped" | "delivered">
) {
  requireBackoffice(user, "orders");
  if (user.role === "staff" && !STAFF_STATUS_TARGETS.has(status)) {
    throw forbidden("Only an administrator can approve an order.");
  }

  const existing = await selectOrderById(user, id);
  if (!existing) return null;

  const nextStatus: Partial<Record<OrderStatus, OrderStatus>> = {
    pending: "confirmed",
    confirmed: "shipped",
    shipped: "delivered",
  };

  if (status !== existing.status && nextStatus[existing.status] !== status) {
    throw conflict(
      `Order cannot move from ${existing.status} to ${status}. Complete each fulfilment step in order.`
    );
  }

  if (
    existing.cancellation_request_status === "requested" &&
    status !== existing.status
  ) {
    throw conflict(
      "Resolve the customer's cancellation request before changing fulfilment status."
    );
  }

  if (status === existing.status) return orderResponse(existing);

  // Prepaid orders are gated on the transfer slip instead of the COD callback.
  if (isPrepaidMethod(existing.payment_method)) {
    if (existing.payment_verification_status !== "verified") {
      throw conflict(
        "Open the customer's transfer slip and mark the payment verified before fulfilment."
      );
    }
  } else if (existing.cod_verification_status !== "approved") {
    throw conflict("Open COD & delivery details, confirm the phone callback and address, and approve COD before fulfilment.");
  }
  if (["shipped", "delivered"].includes(status) && (!existing.courier_name || !existing.delivery_tracking_number)) {
    throw conflict("Save the courier and tracking/reference number before shipping.");
  }

  const now = new Date().toISOString();
  const receiptNumber =
    status === "confirmed"
      ? existing.receipt_number ?? makeReceiptNumber(existing.id)
      : undefined;

  await updateOrderStatus(id, status, orderWriteToken(user), {
    paymentStatus: status === "delivered" ? "collected" : undefined,
    confirmedAt: status === "confirmed" ? now : undefined,
    deliveredAt: status === "delivered" ? now : undefined,
    receiptNumber,
  });

  // No email is sent here. The route schedules the delivery receipt with
  // next/server after(), so a slow or failing mail server can never block or
  // fail a status change -- see notifyOrderDelivered below. The receipt number
  // is still assigned at "confirmed", so it always exists by delivery.
  const order = await selectOrderById(user, id);

  if (order) {
    await insertAuditLog({
      actor_id: user.id,
      action: "order.status.update",
      target_type: "order",
      target_id: id,
      previous_data: { status: existing.status },
      new_data: { status },
    });
  }

  return order ? orderResponse(order) : null;
}

export type DeliveryProgressStage = (typeof trackingSteps)[number];

/** Advance exactly one of the six customer-visible delivery milestones. */
export async function advanceOrderDeliveryProgress(
  user: CurrentUser,
  id: string,
  stage: Exclude<DeliveryProgressStage, "order_placed">
) {
  requireBackoffice(user, "orders");
  if (user.role === "staff" && stage === "verified") {
    throw forbidden("Only an administrator can verify an order.");
  }

  const existing = await selectOrderById(user, id);
  if (!existing) return null;
  if (existing.status === "cancelled" || existing.status === "returned") {
    throw conflict("A closed order cannot move to another delivery step.");
  }

  const current = orderTracking(existing);
  const targetIndex = trackingSteps.indexOf(stage);
  if (targetIndex === current.step) return orderResponse(existing);
  if (targetIndex !== current.step + 1) {
    throw conflict("Complete each of the six delivery steps in order.");
  }
  if (stage === "packed" && existing.status !== "confirmed") {
    throw conflict("Verify the order before marking it packed.");
  }
  if (stage === "out_for_delivery" && existing.status !== "shipped") {
    throw conflict("Hand the order to the courier before marking it out for delivery.");
  }

  if (stage === "verified") {
    await patchOrderStatus(user, id, "confirmed");
  } else if (stage === "handed_to_courier") {
    await patchOrderStatus(user, id, "shipped");
  } else if (stage === "delivered") {
    await patchOrderStatus(user, id, "delivered");
  }

  const now = new Date().toISOString();
  await insertDeliveryEvent({
    order_id: id,
    stage,
    title: trackingLabels[stage],
    created_by: user.id,
  });
  await updateOrderDeliveryService(id, {
    delivery_status_detail: trackingLabels[stage],
    delivery_last_event_at: now,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "order.delivery.progress",
    target_type: "order",
    target_id: id,
    previous_data: { stage: current.stage },
    new_data: { stage },
  }).catch((error) => {
    console.error("[orders] could not audit delivery progress", {
      order_id: id,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

// ---------------------------------------------------------------------------
// Order emails
//
// Called by the route handlers inside next/server after(), i.e. once the
// response has already gone to the browser. Both functions swallow every
// error: an email problem must never fail or undo an order.
// ---------------------------------------------------------------------------

/** Honours the customer's "Order status updates" switch in Settings. */
async function wantsOrderUpdates(userId: string) {
  try {
    const profile = await selectProfileByIdService(userId);
    return profile?.order_updates_enabled ?? true;
  } catch {
    // If the preference cannot be read, default to sending: these are
    // transactional messages about the customer's own purchase.
    return true;
  }
}

/**
 * Fills in the customer's contact details when the caller's own token could
 * not read them.
 *
 * Orders are loaded under the *caller's* access token and the customer's
 * profile rides along as a PostgREST embed. A customer reading their own
 * order always gets it ("Users read own profile"), but an admin only does
 * where the "Admins read all profiles" policy has actually been applied --
 * and where it has not, the embed comes back null rather than erroring. Every
 * order email an admin triggers (the delivery receipt, a failed-attempt
 * notice, a manual resend) then finds no recipient and is silently recorded
 * as "not_configured".
 *
 * So the address is looked up separately, service-role, exactly as
 * wantsOrderUpdates above already reads the same profile for the same reason.
 * This widens no authorization: the caller still had to be able to load the
 * order itself, and nothing here is returned to the browser -- it only feeds
 * the message we are about to send that customer about their own purchase.
 */
async function withCustomerContact(order: OrderRow): Promise<OrderRow> {
  if (order.profiles?.email) return order;

  try {
    const profile = await selectProfileByIdService(order.user_id);
    if (!profile?.email) return order;

    return {
      ...order,
      profiles: {
        email: profile.email,
        full_name: profile.full_name,
        role: profile.role,
      },
    };
  } catch (error) {
    // An email is never worth failing the caller for; sendOrderEmail will
    // report "not_configured" and the caller logs it.
    console.error("[orders] could not resolve customer contact", {
      order_id: order.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return order;
  }
}

type DeliveredReceiptOutcome = ReceiptEmailResult | { status: "not_sent" };

/**
 * Sends the full paid receipt for a delivered order and saves the outcome in
 * receipt_email_status / receipt_sent_at / receipt_email_error. Skips
 * customers who turned off order emails in Settings.
 */
async function emailDeliveredReceipt(
  user: CurrentUser,
  order: OrderRow,
  options: { idempotencySuffix?: string } = {}
): Promise<DeliveredReceiptOutcome> {
  if (!(await wantsOrderUpdates(order.user_id))) {
    await updateOrderStatus(order.id, "delivered", orderWriteToken(user), {
      receiptEmailStatus: "not_sent",
      receiptSentAt: null,
      receiptEmailError: null,
    });
    return { status: "not_sent" };
  }

  const result = await sendOrderEmail(await withCustomerContact(order), {
    kind: "delivered",
    receiptNumber: order.receipt_number ?? makeReceiptNumber(order.id),
    idempotencySuffix: options.idempotencySuffix,
  });

  await updateOrderStatus(order.id, "delivered", orderWriteToken(user), {
    receiptEmailStatus: result.status,
    receiptSentAt: result.status === "sent" ? result.sentAt : null,
    receiptEmailError: result.status === "failed" ? result.error : null,
  });

  return result;
}

/**
 * Admin "Send receipt email": sends the full receipt now, even if one was
 * already sent -- for orders delivered before Gmail was set up, or a customer
 * who lost the first one. Unlike the automatic email it waits for the mail
 * server, so the admin sees at once whether it went out.
 */
export async function resendOrderReceipt(user: CurrentUser, id: string) {
  requireAdmin(user);

  const order = await selectOrderById(user, id);
  if (!order) return null;
  if (order.status !== "delivered") {
    throw conflict("A receipt email can only be sent after the order is delivered.");
  }

  const email = await emailDeliveredReceipt(user, order, {
    idempotencySuffix: `resend-${Date.now()}`,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "order.receipt_email.resend",
    target_type: "order",
    target_id: id,
    previous_data: { receipt_email_status: order.receipt_email_status ?? null },
    new_data: { receipt_email_status: email.status },
  });

  const updated = await selectOrderById(user, id);
  return {
    order: orderResponse(updated ?? order),
    email: {
      status: email.status,
      recipient: order.profiles?.email ?? null,
      error: email.status === "failed" ? email.error : null,
    },
  };
}

/**
 * The bell item and phone message for a new order, without the email. The
 * checkout route waits for this one (briefly) before answering: on Cloud Run
 * the CPU is throttled once the response has gone, so work left to after()
 * can be delayed for minutes and the customer's phone stays silent.
 * notifyOrderPlaced() repeats it later; the dedupe key makes that a no-op.
 */
export async function notifyOrderPlacedInApp(user: CurrentUser, orderId: string) {
  try {
    const order = await selectOrderById(user, orderId);
    if (order) await notifyOrderCustomer(order, { type: "placed" });
  } catch (error) {
    console.error("[orders] placed notice could not run", {
      order_id: orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** "Order received" email, right after a successful checkout. */
export async function notifyOrderPlaced(user: CurrentUser, orderId: string) {
  try {
    const order = await selectOrderById(user, orderId);
    if (order) await notifyOrderCustomer(order, { type: "placed" });
    if (!order || !(await wantsOrderUpdates(order.user_id))) return;

    const result = await sendOrderEmail(await withCustomerContact(order), {
      kind: "placed",
    });

    if (result.status === "failed") {
      console.error("[orders] order-received email failed", {
        order_id: orderId,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[orders] order-received email could not run", {
      order_id: orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Customer notice after an administrator cancels an order. */
export async function notifyOrderCancelled(user: CurrentUser, orderId: string) {
  try {
    const order = await selectOrderById(user, orderId);
    if (!order || order.status !== "cancelled") return;
    await notifyOrderCustomer(order, { type: "cancelled" });
    if (!(await wantsOrderUpdates(order.user_id))) return;

    const result = await sendOrderEmail(await withCustomerContact(order), {
      kind: "cancelled",
      idempotencySuffix: order.cancellation_reason_code ?? "admin",
    });

    if (result.status === "failed") {
      console.error("[orders] cancellation email failed", {
        order_id: orderId,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[orders] cancellation email could not run", {
      order_id: orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Confirmation after staff records the actual prepaid cancellation refund. */
export async function notifyCancellationRefundSent(
  user: CurrentUser,
  orderId: string
) {
  try {
    const order = await selectOrderById(user, orderId);
    if (
      !order ||
      order.cancellation_refund_status !== "sent" ||
      order.payment_status !== "refunded"
    ) return;
    await notifyOrderCustomer(order, { type: "refund_sent" });
    if (!(await wantsOrderUpdates(order.user_id))) return;

    const result = await sendOrderEmail(await withCustomerContact(order), {
      kind: "cancellation_refund_sent",
      idempotencySuffix: order.refund_reference ?? "sent",
    });
    if (result.status === "failed") {
      console.error("[orders] cancellation refund email failed", {
        order_id: orderId,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[orders] cancellation refund email could not run", {
      order_id: orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Customer-facing delivery progress email, scheduled by the order route after
 * an admin saves one of the visible tracking milestones.
 */
export async function notifyOrderProgress(
  user: CurrentUser,
  orderId: string,
  stage: OrderProgressEmailStage
) {
  try {
    const order = await selectOrderById(user, orderId);
    if (order) await notifyOrderCustomer(order, { type: "stage", stage });
    if (!order || !(await wantsOrderUpdates(order.user_id))) return;

    const result = await sendOrderEmail(await withCustomerContact(order), {
      kind: "progress",
      progressStage: stage,
      idempotencySuffix: stage,
    });

    if (result.status === "failed") {
      console.error("[orders] progress email failed", {
        order_id: orderId,
        stage,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[orders] progress email could not run", {
      order_id: orderId,
      stage,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Paid receipt, once the admin marks the order Delivered. The outcome is saved
 * in receipt_email_status / receipt_sent_at / receipt_email_error, which the
 * admin order list already displays.
 */
export async function notifyOrderDelivered(user: CurrentUser, orderId: string) {
  try {
    const order = await selectOrderById(user, orderId);
    if (!order || order.status !== "delivered") return;
    await notifyOrderCustomer(order, { type: "stage", stage: "delivered" });

    // Re-submitting "delivered" must not email the customer a second time.
    if (order.receipt_email_status === "sent") return;

    await emailDeliveredReceipt(user, order);
  } catch (error) {
    console.error("[orders] delivery receipt email could not run", {
      order_id: orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

const PAYMENT_SLIP_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);
export const MAX_PAYMENT_SLIP_BYTES = 10 * 1024 * 1024;

/**
 * The customer's proof of a bank or MMQR transfer. Uploading again after a
 * rejection puts the order back in the admin's queue.
 */
/** Checks a slip file's type and size. Used before an order is created, so a bad file never leaves an order behind. */
export function assertPaymentSlipFile(file: unknown): asserts file is File {
  if (!(file instanceof File) || file.size <= 0) {
    throw badRequest("Upload your transfer slip before placing the order. A photo or screenshot of the transfer is needed.");
  }
  if (!PAYMENT_SLIP_TYPES.has(file.type)) {
    throw badRequest("Upload the slip as a JPG, PNG, WebP or PDF file.");
  }
  if (file.size > MAX_PAYMENT_SLIP_BYTES) {
    throw badRequest("The slip must be smaller than 10 MB.");
  }
}

export async function addPaymentSlip(
  user: CurrentUser,
  orderId: string,
  file: File,
  note: string | null
) {
  if (user.role === "staff") requireBackoffice(user, "orders");
  const order = await selectOrderById(user, orderId);
  if (!order) throw notFound("Order not found.");
  if (!isPrepaidMethod(order.payment_method)) {
    throw conflict("This order is cash on delivery, so no transfer slip is needed.");
  }
  if (order.status === "cancelled" || order.status === "returned") {
    throw conflict("This order is closed.");
  }
  assertPaymentSlipFile(file);

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "slip";
  const storagePath = `${user.id}/${orderId}/${randomUUID()}-${safeName}`;
  await uploadPaymentSlipObject(storagePath, await file.arrayBuffer(), file.type);

  const slip = await insertPaymentSlip({
    order_id: orderId,
    uploaded_by: user.id,
    storage_path: storagePath,
    file_name: file.name.slice(0, 200),
    content_type: file.type,
    size_bytes: file.size,
    note: note?.trim() || null,
  });

  if (order.payment_verification_status !== "verified") {
    await updateOrderPaymentService(orderId, {
      payment_verification_status: "pending",
      payment_rejected_reason: null,
      // The correction request has been answered. What already arrived stays
      // on the record: the admin adds this new slip to it rather than
      // starting the count again.
      payment_correction_reason: null,
      payment_correction_requested_at: null,
    });
  }

  return slip;
}

/** Short-lived signed link to one slip: the customer's own, or any for an admin. */
export async function getPaymentSlipUrl(user: CurrentUser, orderId: string, slipId: string) {
  if (user.role === "staff") requireBackoffice(user, "orders", "queue");
  const [order, slip] = await Promise.all([
    selectOrderById(user, orderId),
    selectPaymentSlipById(slipId),
  ]);
  if (!order || !slip || slip.order_id !== order.id) {
    throw notFound("Payment slip not found.");
  }
  return createPaymentSlipSignedUrl(slip.storage_path);
}

/**
 * Admin decision on the slip. Verifying records the money as collected, which
 * is what lets the order move on to confirmed and shipped.
 *
 * "correction_requested" is the middle option: the order stays open, what
 * actually arrived is recorded, and the customer is shown the exact difference
 * instead of being told to start again.
 */
export async function verifyOrderPayment(
  user: CurrentUser,
  id: string,
  input: {
    decision: "verified" | "rejected" | "correction_requested";
    payment_reference?: string | null;
    reason?: string | null;
    amount_received?: number | null;
    correction_reason?: PaymentCorrectionReason | null;
  }
) {
  requireBackoffice(user, "orders");

  const existing = await selectOrderById(user, id);
  if (!existing) return null;
  if (!isPrepaidMethod(existing.payment_method)) {
    throw conflict("This order is cash on delivery, so there is no transfer to verify.");
  }

  const correction = input.decision === "correction_requested";
  const slipCount = (existing.payment_slips ?? []).length;
  if (input.decision === "verified" && slipCount === 0) {
    throw conflict("Ask the customer to upload the transfer slip before verifying the payment.");
  }
  if (correction && slipCount === 0) {
    throw conflict("There is no slip to correct yet. Wait for the customer to upload one.");
  }

  // Null means "not counted" and is deliberately different from 0 ("nothing
  // arrived"): the customer's next-step message reads the two differently.
  const amountReceived = correction
    ? typeof input.amount_received === "number"
      ? input.amount_received
      : null
    : existing.payment_amount_received ?? null;

  if (correction && amountReceived === existing.total_amount) {
    throw conflict(
      "That is the full order total, so there is nothing to correct — verify the payment instead."
    );
  }

  const now = new Date().toISOString();
  await updateOrderPaymentService(id, {
    payment_verification_status: input.decision,
    payment_verified_at: input.decision === "verified" ? now : null,
    payment_verified_by: input.decision === "verified" ? user.id : null,
    payment_reference: input.payment_reference?.trim() || existing.payment_reference || null,
    // One column for "what we told the customer about their payment", whether
    // it was refused outright or only needs correcting.
    payment_rejected_reason: input.decision === "verified" ? null : input.reason?.trim() || null,
    payment_amount_received: amountReceived,
    payment_correction_reason: correction ? input.correction_reason ?? "other" : null,
    payment_correction_requested_at: correction ? now : null,
    payment_status: input.decision === "verified" ? "collected" : "unpaid",
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "order.payment.verify",
    target_type: "order",
    target_id: id,
    previous_data: { payment_verification_status: existing.payment_verification_status ?? null },
    new_data: {
      payment_verification_status: input.decision,
      payment_reference: input.payment_reference?.trim() || null,
      reason: input.reason?.trim() || null,
      amount_received: amountReceived,
      correction_reason: correction ? input.correction_reason ?? "other" : null,
    },
  }).catch((error) => {
    console.error("[orders] could not record the payment decision", {
      order_id: id,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  const updated = await selectOrderById(user, id);
  // Tell the customer about the decision (bell and phone); it never blocks or fails the review.
  if (updated) await notifyOrderCustomer(updated, { type: "payment", decision: input.decision });
  return updated ? orderResponse(updated) : null;
}

/** Planned delivery attempts before the admin is asked to cancel instead. */
export const MAX_DELIVERY_ATTEMPTS = 3;

export type DeliveryAttemptReason =
  | "no_answer"
  | "phone_off"
  | "address_problem"
  | "customer_rescheduled"
  | "nobody_home";

function failedAttemptCount(order: OrderRow) {
  return (order.delivery_events ?? []).filter((event) => event.stage === "delivery_failed").length;
}

/**
 * The courier could not hand the order over. This records an attempt and tells
 * the customer we will contact them again; it never changes the order status,
 * so the order simply waits for the next attempt and nothing is un-shipped.
 */
export async function recordFailedDeliveryAttempt(
  user: CurrentUser,
  id: string,
  input: {
    reason: DeliveryAttemptReason;
    next_attempt_at?: string | null;
    admin_note?: string | null;
  }
) {
  requireBackoffice(user, "orders");

  const existing = await selectOrderById(user, id);
  if (!existing) return null;
  if (existing.status !== "shipped") {
    throw conflict(
      "A failed delivery attempt can only be recorded while the order is shipped."
    );
  }

  const attempt = failedAttemptCount(existing) + 1;
  const reasonEn = translate("en", `delivery.reason.${input.reason}`);
  const reasonMy = translate("my", `delivery.reason.${input.reason}`);
  // Stored in both languages: the admin list and the audit log show this text
  // as-is, and the customer's order page renders its own translated version.
  const detail = [
    `${translate("en", "delivery.attempt.heading")} (${translate("en", "delivery.attempt.count", {
      attempt,
      max: MAX_DELIVERY_ATTEMPTS,
    })}): ${reasonEn}. ${translate("en", "delivery.attempt.message")}`,
    `${translate("my", "delivery.attempt.heading")} (${translate("my", "delivery.attempt.count", {
      attempt,
      max: MAX_DELIVERY_ATTEMPTS,
    })}): ${reasonMy}။ ${translate("my", "delivery.attempt.message")}`,
    input.admin_note?.trim() ? input.admin_note.trim() : "",
  ]
    .filter(Boolean)
    .join("\n");

  await insertDeliveryEvent({
    order_id: id,
    stage: "delivery_failed",
    title: `Delivery attempt ${attempt} failed`,
    description: `${reasonEn}${input.admin_note?.trim() ? ` — ${input.admin_note.trim()}` : ""}`,
    created_by: user.id,
  });

  await updateOrderDeliveryService(id, {
    delivery_status_detail: detail,
    delivery_last_event_at: new Date().toISOString(),
    // A planned next attempt doubles as the customer's new estimated arrival.
    ...(input.next_attempt_at ? { estimated_delivery_at: input.next_attempt_at } : {}),
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "order.delivery.attempt_failed",
    target_type: "order",
    target_id: id,
    new_data: {
      attempt,
      reason: input.reason,
      next_attempt_at: input.next_attempt_at ?? null,
      admin_note: input.admin_note?.trim() || null,
    },
  }).catch((error) => {
    console.error("[orders] could not record the delivery attempt", {
      order_id: id,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  const updated = await selectOrderById(user, id);
  return {
    order: orderResponse(updated ?? existing),
    attempt,
    maxAttempts: MAX_DELIVERY_ATTEMPTS,
  };
}

/**
 * "We tried to deliver" email, sent after the response like the other order
 * emails. Honours the customer's order-updates setting and never throws.
 */
export async function notifyDeliveryAttemptFailed(
  user: CurrentUser,
  orderId: string,
  reason: DeliveryAttemptReason,
  nextAttemptAt: string | null
) {
  try {
    const order = await selectOrderById(user, orderId);
    if (order) await notifyOrderCustomer(order, { type: "attempt_failed", attempt: failedAttemptCount(order) });
    if (!order || !(await wantsOrderUpdates(order.user_id))) return;

    const result = await sendOrderEmail(await withCustomerContact(order), {
      kind: "attempt_failed",
      attempt: {
        number: failedAttemptCount(order),
        max: MAX_DELIVERY_ATTEMPTS,
        reason,
        nextAttemptAt,
      },
      idempotencySuffix: `attempt-${failedAttemptCount(order)}`,
    });

    if (result.status === "failed") {
      console.error("[orders] delivery attempt email failed", {
        order_id: orderId,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[orders] delivery attempt email could not run", {
      order_id: orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * "Cancel my order". If the shop has not checked it yet and no payment can be
 * on its way, it is cancelled at once (stock goes back in the same step).
 * Otherwise it falls back to a normal cancellation request for the shop to
 * answer, so the customer never has to know which path applied.
 */
export async function cancelOwnOrder(user: CurrentUser, id: string, reason: string) {
  if (user.role === "admin" || user.role === "staff") throw forbidden("Back-office accounts cannot cancel as a customer.");
  const existing = await selectOrderById(user, id);
  if (!existing) return null;

  const request = async () => {
    const order = await requestOrderAction(user, id, { action: "request_cancellation", reason });
    return order ? { mode: "requested" as const, order } : null;
  };

  if (!canCancelInstantly(existing)) return request();

  try {
    await customerCancelOrderRpc({ user_id: user.id, order_id: id, reason });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Not eligible any more (someone checked it a moment ago), or the database
    // function has not been created yet: a request still works.
    if (message.includes("CANCEL_NOT_INSTANT") || message.includes("customer_cancel_order")) return request();
    throw mapOrderLifecycleError(error);
  }

  await restoreSheetStockForCancelledOrder(user.id, existing);
  const updated = await selectOrderById(user, id);
  return updated ? { mode: "cancelled" as const, order: orderResponse(updated) } : null;
}

export async function requestOrderAction(
  user: CurrentUser,
  id: string,
  input:
    | { action: "request_cancellation"; reason: string }
    | {
        action: "request_return";
        reason: string;
        reason_code: ReturnReasonCode;
        pickup_method: ReturnPickupMethod;
        pickup_address?: string | null;
        evidence_url?: string | null;
        evidence_attestation: true;
      }
) {
  requireCustomerAccount(user);
  const existing = await selectOrderById(user, id);
  if (!existing) return null;

  try {
    await requestOrderActionRpc({
      user_id: user.id,
      order_id: id,
      request_type:
        input.action === "request_cancellation" ? "cancellation" : "return",
      reason: input.reason,
      reason_code:
        input.action === "request_return" ? input.reason_code : null,
      pickup_method:
        input.action === "request_return" ? input.pickup_method : null,
      pickup_address:
        input.action === "request_return" ? input.pickup_address ?? null : null,
    });
  } catch (error) {
    throw mapOrderLifecycleError(error);
  }

  if (input.action === "request_return" && input.evidence_url) {
    await insertReturnEvidence({
      order_id: id,
      uploaded_by: user.id,
      evidence_kind:
        input.reason_code === "damaged_in_transit" || input.reason_code === "defective"
          ? "unboxing_video"
          : "other",
      external_url: input.evidence_url,
      file_name: "Customer evidence link",
    });
  }

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

// ---------------------------------------------------------------------------
// Google Sheet stock for cancelled orders
//
// Checkout deducts from the database (atomically) and then, best-effort, from
// the workbook. Cancellation restocks the database inside the SQL function, so
// the workbook must be restocked here -- by exactly what checkout removed from
// it, once, and without ever blocking the cancellation.
// ---------------------------------------------------------------------------

const SHEET_STOCK_DEDUCTED = "sheet_stock_deducted";
const SHEET_WRITE_BACK_FAILED = "sheet_write_back_failed";
const SHEET_STOCK_RESTORED = "sheet_stock_restored";

async function recordOrderSheetEvent(
  actorId: string,
  orderId: string,
  action: string,
  newData: Record<string, unknown>
) {
  await insertAuditLog({
    actor_id: actorId,
    action,
    target_type: "order",
    target_id: orderId,
    new_data: newData,
  }).catch((error) => {
    console.error("[orders] could not record a sheet stock event", {
      order_id: orderId,
      action,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

/**
 * Orders placed before deductions were recorded: checkout always wrote the
 * ordered quantity to the sheet (failures were logged separately), so restore
 * that quantity for every line that came from the workbook.
 */
async function orderLineRestockItems(order: OrderRow): Promise<SheetRestockItem[]> {
  const lines = (order.order_items ?? []).filter((line) => line.quantity > 0);
  if (lines.length === 0) return [];

  const products = await selectProductsByIdsService(
    lines.map((line) => line.product_id)
  );
  const sourceKeyById = new Map(
    products.map((product) => [product.id, product.source_key])
  );
  const quantityByKey = new Map<string, number>();

  for (const line of lines) {
    const sourceKey = sourceKeyById.get(line.product_id);
    // Products added by hand in admin are not in the workbook.
    if (!sourceKey) continue;
    quantityByKey.set(sourceKey, (quantityByKey.get(sourceKey) ?? 0) + line.quantity);
  }

  return [...quantityByKey].map(([sourceKey, quantity]) => {
    const units = lines.filter(line => sourceKeyById.get(line.product_id) === sourceKey).flatMap(line => line.allocated_units ?? []);
    return { sourceKey, quantity, ...(units.length ? { units } : {}) };
  });
}

/**
 * Adds a cancelled order's units back to the Google Sheet. Never throws: the
 * cancellation has already committed, so every problem is logged instead and
 * written to the audit log where an admin can see it.
 */
export async function restoreSheetStockForCancelledOrder(
  actorId: string,
  order: OrderRow
) {
  if (!hasGoogleSheetsConfig()) return;

  // Takes turns with the product sync; see sheet-stock-lock.ts.
  return withSheetStockLock(() => restoreSheetStockLocked(actorId, order));
}

async function restoreSheetStockLocked(actorId: string, order: OrderRow) {
  let wroteToSheet = false;

  try {
    const events = await selectOrderAuditEvents(order.id, [
      SHEET_STOCK_DEDUCTED,
      SHEET_WRITE_BACK_FAILED,
      SHEET_STOCK_RESTORED,
    ]);

    // Never add the same units back twice.
    if (events.some((event) => event.action === SHEET_STOCK_RESTORED)) return;

    const deducted = events.find((event) => event.action === SHEET_STOCK_DEDUCTED);
    let items: SheetRestockItem[];

    if (order.order_items?.some(line => (line.allocated_units?.length ?? 0) > 0)) {
      items = await orderLineRestockItems(order);
    } else if (deducted) {
      items = readSheetDeductionRecord(deducted.new_data);
    } else if (events.some((event) => event.action === SHEET_WRITE_BACK_FAILED)) {
      // Checkout's deduction never reached the sheet. Adding units back now
      // would push the sheet above the real stock.
      await recordOrderSheetEvent(actorId, order.id, "sheet_stock_restore_skipped", {
        reason:
          "The checkout deduction never reached the Google Sheet, so there was nothing to add back.",
      });
      return;
    } else {
      items = await orderLineRestockItems(order);
    }

    if (items.length === 0) return;

    const updates = await incrementSheetQuantities(items);
    wroteToSheet = true;

    const written = updates
      .filter((update) => update.cells.length > 0)
      .map((update) => ({
        sourceKey: update.sourceKey,
        quantity: update.cells.reduce((sum, cell) => sum + (cell.to - cell.from), 0),
      }));
    const notRestored = updates
      .filter((update) => update.shortfall > 0)
      .map((update) => ({ sourceKey: update.sourceKey, quantity: update.shortfall }));

    // Recorded before the baseline step, so a baseline failure can never lead
    // to the units being added to the sheet a second time.
    await recordOrderSheetEvent(actorId, order.id, SHEET_STOCK_RESTORED, {
      items: written,
      not_restored: notRestored,
    });

    if (notRestored.length > 0) {
      console.warn("[orders] some cancelled units are no longer in the Google Sheet", {
        order_id: order.id,
        not_restored: notRestored,
      });
    }

    // The storefront wrote these units itself, so move each sync baseline by
    // the same amount; otherwise the next sync would add them to the store's
    // stock a second time.
    await adjustSheetStockBaselines(
      written.map((entry) => ({ sourceKey: entry.sourceKey, delta: entry.quantity }))
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    console.error("[orders] cancelled-order sheet restock failed", {
      order_id: order.id,
      wrote_to_sheet: wroteToSheet,
      error: message,
    });

    await recordOrderSheetEvent(
      actorId,
      order.id,
      wroteToSheet ? "sheet_stock_baseline_failed" : "sheet_stock_restore_failed",
      {
        error: message,
        action_needed: wroteToSheet
          ? "The units were added back to the Google Sheet, but the sync baseline was not moved. Check stock before the next sheet sync."
          : "The units were NOT added back to the Google Sheet. Add them by hand; the website stock is already correct.",
      }
    );
  }
}

export async function adminCancelOrder(
  user: CurrentUser,
  id: string,
  input: {
    reason_code: "out_of_stock" | "pricing_error" | "customer_request" | "other";
    reason: string;
    admin_note?: string | null;
  }
) {
  requireAdmin(user);
  const existing = await selectOrderById(user, id);
  if (!existing) return null;

  const isPrepaid = isPrepaidMethod(existing.payment_method);
  const paymentReviewFinished = ["verified", "rejected"].includes(
    existing.payment_verification_status ?? "pending"
  );
  const verifiedPaymentIsCollected =
    existing.payment_verification_status !== "verified" ||
    existing.payment_status === "collected";
  if (isPrepaid && (!paymentReviewFinished || !verifiedPaymentIsCollected)) {
    throw conflict(
      "Finish checking the customer's payment before cancelling a prepaid order."
    );
  }

  try {
    await adminCancelOrderRpc({
      actor_id: user.id,
      order_id: id,
      reason_code: input.reason_code,
      reason: input.reason,
      admin_note: input.admin_note ?? null,
    });
  } catch (error) {
    throw mapOrderLifecycleError(error);
  }

  // The database already put the stock back inside admin_cancel_order().
  await restoreSheetStockForCancelledOrder(user.id, existing);

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

/** Customer supplies the destination for a verified prepaid cancellation. */
export async function submitCancellationRefundDetails(
  user: CurrentUser,
  id: string,
  input: { bank_name: string; account_name: string; account_number: string }
) {
  if (user.role === "admin" || user.role === "staff") {
    throw forbidden("Back-office accounts cannot submit customer refund details.");
  }

  const order = await selectOrderById(user, id);
  if (!order) return null;
  if (
    order.status !== "cancelled" ||
    !isPrepaidMethod(order.payment_method) ||
    order.payment_status !== "collected" ||
    !["details_required", "pending"].includes(
      order.cancellation_refund_status ?? "none"
    )
  ) {
    throw conflict("This order is not waiting for refund bank information.");
  }

  await updateOrderPaymentService(id, {
    cancellation_refund_status: "pending",
    cancellation_refund_bank_name: input.bank_name.trim(),
    cancellation_refund_account_name: input.account_name.trim(),
    cancellation_refund_account_number: input.account_number.trim(),
    cancellation_refund_details_submitted_at: new Date().toISOString(),
    refund_amount: order.total_amount,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "order.cancellation_refund.details_submitted",
    target_type: "order",
    target_id: id,
    previous_data: { refund_status: order.cancellation_refund_status ?? "none" },
    // Never place bank details in the audit trail.
    new_data: { refund_status: "pending", bank_details_provided: true },
  });

  const refreshed = await selectOrderById(user, id);
  return refreshed ? orderResponse(refreshed) : null;
}

/** Admin records the real transfer only after sending the money. */
export async function completeCancellationRefund(
  user: CurrentUser,
  id: string,
  input: {
    refund_method: "bank_transfer" | "mobile_wallet";
    refund_reference: string;
    refund_amount: number;
    admin_note?: string | null;
  }
) {
  requireAdmin(user);
  const order = await selectOrderById(user, id);
  if (!order) return null;
  if (
    order.status !== "cancelled" ||
    order.cancellation_refund_status !== "pending" ||
    order.payment_status !== "collected"
  ) {
    throw conflict("Wait for the customer to provide refund bank information first.");
  }
  if (input.refund_amount > order.total_amount) {
    throw badRequest("Refund amount cannot be greater than the order total.");
  }

  const now = new Date().toISOString();
  await updateOrderPaymentService(id, {
    cancellation_refund_status: "sent",
    payment_status: "refunded",
    refund_method: input.refund_method,
    refund_reference: input.refund_reference.trim(),
    refund_amount: input.refund_amount,
    refund_completed_at: now,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: "order.cancellation_refund.sent",
    target_type: "order",
    target_id: id,
    previous_data: { refund_status: order.cancellation_refund_status },
    new_data: {
      refund_status: "sent",
      refund_method: input.refund_method,
      refund_amount: input.refund_amount,
      refund_reference: input.refund_reference.trim(),
      admin_note: input.admin_note?.trim() || null,
    },
  });

  const refreshed = await selectOrderById(user, id);
  return refreshed ? orderResponse(refreshed) : null;
}

export async function advanceReturnWorkflow(
  user: CurrentUser,
  id: string,
  input:
    | {
        action: "advance_return";
        stage: "schedule_pickup";
        scheduled_for: string;
        instructions?: string | null;
        tracking_number?: string | null;
        admin_note?: string | null;
      }
    | {
        action: "advance_return";
        stage: "mark_received";
        inspection_notes?: string | null;
        restock_approved: boolean;
        admin_note?: string | null;
      }
    | {
        action: "advance_return";
        stage: "complete_refund";
        refund_method: RefundMethod;
        refund_reference?: string | null;
        refund_amount: number;
        admin_note?: string | null;
      }
) {
  requireAdmin(user);
  const existing = await selectOrderById(user, id);
  if (!existing) return null;

  try {
    await advanceReturnWorkflowRpc({
      actor_id: user.id,
      order_id: id,
      action: input.stage,
      scheduled_for:
        input.stage === "schedule_pickup" ? input.scheduled_for : null,
      instructions:
        input.stage === "schedule_pickup" ? input.instructions ?? null : null,
      tracking_number:
        input.stage === "schedule_pickup"
          ? input.tracking_number ?? null
          : null,
      inspection_notes:
        input.stage === "mark_received" ? input.inspection_notes ?? null : null,
      restock_approved:
        input.stage === "mark_received" ? input.restock_approved : null,
      refund_method:
        input.stage === "complete_refund" ? input.refund_method : null,
      refund_reference:
        input.stage === "complete_refund"
          ? input.refund_reference ?? null
          : null,
      refund_amount:
        input.stage === "complete_refund" ? input.refund_amount : null,
      admin_note: input.admin_note ?? null,
    });
  } catch (error) {
    throw mapOrderLifecycleError(error);
  }

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

export async function updateOrderDelivery(
  user: CurrentUser,
  id: string,
  input: {
    verification_status: CodVerificationStatus;
    callback_confirmed: boolean;
    address_confirmed: boolean;
    verification_note?: string | null;
    verification_method?: "phone_callback" | "cod_deposit" | "admin_review" | null;
    courier_name?: string | null;
    tracking_number?: string | null;
    estimated_delivery_at?: string | null;
    stage?: DeliveryEventStage | null;
    event_title?: string | null;
    event_description?: string | null;
    event_location?: string | null;
  }
) {
  requireAdmin(user);
  const existing = await selectOrderById(user, id);
  if (!existing) return null;
  if (existing.status === "cancelled" || existing.status === "returned") {
    throw conflict("Delivery details cannot be changed for a closed order.");
  }

  const problem = codReviewError(input);
  if (problem) throw badRequest(problem);
  // One transaction: row lock, staff evidence, order fields, event and audit.
  await reviewOrderDeliveryRpc(user.id, id, input);

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

const RETURN_EVIDENCE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
]);
export const MAX_RETURN_EVIDENCE_BYTES = 25 * 1024 * 1024;

export async function addReturnEvidence(
  user: CurrentUser,
  orderId: string,
  file: File,
  evidenceKind: ReturnEvidenceKind
) {
  if (user.role === "staff") requireBackoffice(user, "queue");
  const order = await selectOrderById(user, orderId);
  if (!order) throw notFound("Order not found.");
  if (order.status !== "delivered" || !order.delivered_at) {
    throw conflict("Evidence can be uploaded after the order is delivered.");
  }
  if (Date.now() > new Date(order.delivered_at).getTime() + 7 * 24 * 60 * 60 * 1000) {
    throw conflict("The 7-day online return request window has expired.");
  }
  if (!RETURN_EVIDENCE_TYPES.has(file.type)) {
    throw badRequest("Upload a JPG, PNG, WebP, MP4, or MOV file.");
  }
  if (file.size <= 0 || file.size > MAX_RETURN_EVIDENCE_BYTES) {
    throw badRequest("Each evidence file must be 25 MB or smaller. Use a secure HTTPS link for a longer video.");
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "evidence";
  const storagePath = `${user.id}/${orderId}/${randomUUID()}-${safeName}`;
  await uploadReturnEvidenceObject(storagePath, await file.arrayBuffer(), file.type);
  return insertReturnEvidence({
    order_id: orderId,
    uploaded_by: user.id,
    evidence_kind: evidenceKind,
    storage_path: storagePath,
    file_name: file.name.slice(0, 200),
    content_type: file.type,
    size_bytes: file.size,
  });
}

export async function getReturnEvidenceUrl(
  user: CurrentUser,
  orderId: string,
  evidenceId: string
) {
  if (user.role === "staff") requireBackoffice(user, "queue", "orders");
  const [order, evidence] = await Promise.all([
    selectOrderById(user, orderId),
    selectReturnEvidenceById(evidenceId),
  ]);
  if (!order || !evidence || evidence.order_id !== order.id) {
    throw notFound("Evidence not found.");
  }
  if (evidence.external_url) return evidence.external_url;
  if (!evidence.storage_path) throw notFound("Evidence file is missing.");
  return createReturnEvidenceSignedUrl(evidence.storage_path);
}

// ---------------------------------------------------------------------------
// "Get help with this order" cases
//
// One button, one case. The order, its payment slips, its delivery events and
// the customer's existing chat are joined up server-side, so the customer
// never has to retype what the shop can already see.
// ---------------------------------------------------------------------------

const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** When the 7-day online return window closes, or null before delivery. */
export function returnWindowEndsAt(order: OrderRow) {
  return order.delivered_at
    ? new Date(new Date(order.delivered_at).getTime() + RETURN_WINDOW_MS).toISOString()
    : null;
}

function returnWindowIsOpen(order: OrderRow) {
  const endsAt = returnWindowEndsAt(order);
  return Boolean(endsAt) && Date.now() <= new Date(endsAt!).getTime();
}

const HELP_TOPIC_LABELS: Record<HelpCaseTopic, string> = {
  payment: "Payment problem",
  delivery: "Delivery problem",
  faulty_item: "Wrong or faulty item",
  cancel_order: "Cancel order",
  warranty: "Warranty help",
};

export async function openOrderHelpCase(
  user: CurrentUser,
  orderId: string,
  input: { topic: HelpCaseTopic; summary: string }
) {
  if (user.role === "admin" || user.role === "staff") {
    throw forbidden("Back-office accounts open cases from the staff inbox.");
  }

  const order = await selectOrderById(user, orderId);
  if (!order) throw notFound("Order not found.");

  // The case rides on the customer's single support thread, so the admin
  // replies in the conversation they already know instead of a second inbox.
  const conversation = await ensureSupportConversation(user.id);

  const helpCase = await insertOrderHelpCase({
    order_id: orderId,
    customer_id: user.id,
    topic: input.topic,
    summary: input.summary,
    conversation_id: conversation?.id ?? null,
  });

  if (conversation) {
    // The header is written in English because it is an admin-facing label;
    // the customer's own words follow underneath, untouched.
    await insertSupportMessage({
      conversation_id: conversation.id,
      sender_id: user.id,
      sender_role: "customer",
      body: `[${HELP_TOPIC_LABELS[input.topic]}] Order #${orderId
        .slice(0, 8)
        .toUpperCase()}\n\n${input.summary}`,
    }).catch((error) => {
      // The case itself is already saved; a failed chat post must not lose it.
      console.error("[help] could not post the opening chat message", {
        case_id: helpCase?.id,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  return helpCase;
}

export async function listAdminHelpCases(user: CurrentUser) {
  requireBackoffice(user, "queue");
  const cases = await selectHelpCases();
  return user.role === "staff"
    ? cases.map(({ profiles, ...helpCase }) => ({
        ...helpCase,
        profiles: profiles ? { full_name: profiles.full_name ?? null } : null,
      }))
    : cases;
}

/**
 * Everything the administrator needs to judge one case in a single response:
 * the order with its payment slips and delivery events, the uploaded evidence,
 * any return requests on that order, and the chat.
 */
export async function getAdminHelpCase(user: CurrentUser, caseId: string) {
  requireBackoffice(user, "queue");

  const helpCase = await selectHelpCaseById(caseId);
  if (!helpCase) throw notFound("Help case not found.");

  const [order, returnRequests, conversationMessages] = await Promise.all([
    selectOrderById(user, helpCase.order_id),
    selectReturnRequestsForCustomer(helpCase.customer_id),
    helpCase.conversation_id
      ? selectSupportMessages(helpCase.conversation_id)
      : Promise.resolve([]),
  ]);

  return {
    case:
      user.role === "staff"
        ? { ...helpCase, profiles: helpCase.profiles ? { full_name: helpCase.profiles.full_name ?? null } : null }
        : helpCase,
    order: order ? (user.role === "staff" ? staffOrderResponse(order) : orderResponse(order)) : null,
    return_requests: returnRequests
      .filter((request) => request.order_id === helpCase.order_id)
      .map((request) => user.role === "staff" ? staffReturnRequestResponse(request) : request),
    messages: await supportMessagesResponse(conversationMessages),
  };
}

export async function updateHelpCase(
  user: CurrentUser,
  caseId: string,
  input: { status: HelpCaseStatus; admin_note?: string | null }
) {
  requireBackoffice(user, "queue");

  const existing = await selectHelpCaseById(caseId);
  if (!existing) throw notFound("Help case not found.");

  const updated = await updateHelpCaseService(caseId, {
    status: input.status,
    admin_note: input.admin_note?.trim() || null,
    assigned_admin_id: existing.assigned_admin_id ?? user.id,
    resolved_at:
      input.status === "resolved" || input.status === "closed"
        ? new Date().toISOString()
        : null,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: `help_case.${input.status}`,
    target_type: "order_help_case",
    target_id: caseId,
    previous_data: { status: existing.status },
    new_data: { status: input.status, admin_note: input.admin_note ?? null },
  });

  return updated;
}

// ---------------------------------------------------------------------------
// Per-item return requests
//
// A request names ONE order line. Several lines of one order can sit at
// different stages, so returning a faulty mouse never touches the laptop.
// ---------------------------------------------------------------------------

export async function createItemReturnRequest(
  user: CurrentUser,
  input: {
    order_id: string;
    order_item_id: string;
    quantity: number;
    reason_code: ReturnReasonCode;
    description: string;
    preferred_resolution: ReturnResolution;
    collection_method: ReturnPickupMethod;
    pickup_address?: string | null;
    refund_bank_name?: string | null;
    refund_account_name?: string | null;
    refund_account_number?: string | null;
    preferred_service_at?: string | null;
    unboxing_video_confirmed: boolean;
    evidence_url?: string | null;
  }
) {
  if (user.role === "admin" || user.role === "staff") {
    throw forbidden("Back-office accounts cannot open a return for a customer.");
  }

  const order = await selectOrderById(user, input.order_id);
  if (!order) throw notFound("Order not found.");
  if (order.status !== "delivered" || !order.delivered_at) {
    throw conflict("A return can only be requested after the order is delivered.");
  }
  if (!returnWindowIsOpen(order)) {
    throw conflict("The 7-day return request window has expired.");
  }

  const line = (order.order_items ?? []).find(
    (item) => item.id === input.order_item_id
  );
  if (!line) throw badRequest("Choose an item from this order.");
  if (input.quantity > line.quantity) {
    throw badRequest(
      `You ordered ${line.quantity} of this item, so you cannot return ${input.quantity}.`
    );
  }

  let request: ReturnRequestRow;

  try {
    request = await insertReturnRequest({
      order_id: input.order_id,
      order_item_id: input.order_item_id,
      customer_id: user.id,
      quantity: input.quantity,
      reason_code: input.reason_code,
      description: input.description,
      preferred_resolution: input.preferred_resolution,
      collection_method: input.collection_method,
      pickup_address: input.pickup_address ?? null,
      refund_bank_name: input.refund_bank_name ?? null,
      refund_account_name: input.refund_account_name ?? null,
      refund_account_number: input.refund_account_number ?? null,
      preferred_service_at: input.preferred_service_at ?? null,
      unboxing_video_confirmed: input.unboxing_video_confirmed,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // The partial unique index: one live claim per line at a time.
    if (message.includes("return_requests_one_open_per_item")) {
      throw conflict(
        "You already have a return request open for this item. Please wait for our decision."
      );
    }
    if (/schema cache|does not exist|Could not find/i.test(message)) {
      throw serviceUnavailable(
        "Returns are not fully set up yet. Apply the return migrations through supabase/migrations/2026-09-24-return-payout-and-service-date.sql, then try again."
      );
    }
    throw error;
  }

  if (input.evidence_url) {
    await insertReturnEvidence({
      order_id: input.order_id,
      uploaded_by: user.id,
      evidence_kind: "unboxing_video",
      external_url: input.evidence_url,
      file_name: "Customer video link",
      return_request_id: request.id,
    });
  }

  return selectReturnRequestById(request.id);
}

const RETURN_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const RETURN_VIDEO_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm"]);
const MAX_RETURN_PHOTO_BYTES = 10 * 1024 * 1024;
// Cloud Run caps an HTTP/1 request body at 32 MiB, so a longer clip has to
// arrive as a link instead. About 30 seconds of phone video fits in 25 MB.
export const MAX_RETURN_VIDEO_BYTES = 25 * 1024 * 1024;

export async function addReturnRequestEvidence(
  user: CurrentUser,
  requestId: string,
  file: File,
  evidenceKind: ReturnEvidenceKind
) {
  const request = await selectReturnRequestById(requestId);
  if (!request) throw notFound("Return request not found.");
  if (user.role !== "admin" && request.customer_id !== user.id) {
    throw notFound("Return request not found.");
  }

  const isVideo = RETURN_VIDEO_TYPES.has(file.type);
  if (!isVideo && !RETURN_PHOTO_TYPES.has(file.type)) {
    throw badRequest("Upload a JPG, PNG or WebP photo, or an MP4, MOV or WebM video.");
  }

  const limit = isVideo ? MAX_RETURN_VIDEO_BYTES : MAX_RETURN_PHOTO_BYTES;
  if (file.size <= 0 || file.size > limit) {
    throw badRequest(
      isVideo
        ? "The video must be 25 MB or smaller (about 30 seconds). For a longer video, paste a secure link instead."
        : "Each photo must be 10 MB or smaller."
    );
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "evidence";
  const storagePath = `${user.id}/${request.order_id}/${randomUUID()}-${safeName}`;
  await uploadReturnEvidenceObject(storagePath, await file.arrayBuffer(), file.type);

  return insertReturnEvidence({
    order_id: request.order_id,
    uploaded_by: user.id,
    evidence_kind: evidenceKind,
    storage_path: storagePath,
    file_name: file.name.slice(0, 200),
    content_type: file.type,
    size_bytes: file.size,
    return_request_id: request.id,
  });
}

export async function listCustomerReturnRequests(user: CurrentUser) {
  return selectReturnRequestsForCustomer(user.id);
}

/**
 * Sends the customer a transactional update for every visible return/refund
 * transition. Route handlers call this from next/server after(), so an email
 * provider problem can never delay or roll back the status change.
 */
export async function notifyReturnProgress(
  requestId: string,
  event: ReturnEmailEvent,
  idempotencySuffix?: string
) {
  try {
    const request = await selectReturnRequestById(requestId);
    if (request) await notifyReturnCustomer(request.customer_id, { id: request.id, order_id: request.order_id }, event, idempotencySuffix);
    if (!request || !(await wantsOrderUpdates(request.customer_id))) return;

    // Some databases do not expose the joined profile to the service query.
    // Resolve it separately, just as order emails do for admin-triggered mail.
    let withContact = request;
    if (!request.profiles?.email) {
      const profile = await selectProfileByIdService(request.customer_id);
      if (profile?.email) {
        withContact = {
          ...request,
          profiles: {
            email: profile.email,
            full_name: profile.full_name,
            role: profile.role,
          },
        };
      }
    }

    const result = await sendReturnStatusEmail(withContact, event, {
      idempotencySuffix,
    });
    if (result.status === "failed") {
      console.error("[returns] status email failed", {
        return_request_id: requestId,
        event,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[returns] status email could not run", {
      return_request_id: requestId,
      event,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function listAdminReturnRequests(user: CurrentUser) {
  requireBackoffice(user, "queue");
  const requests = await selectReturnRequests();
  return user.role === "staff"
    ? requests.map(staffReturnRequestResponse)
    : requests;
}

// ---------------------------------------------------------------------------
// The admin work queue
//
// Three different kinds of case land in one list: orders needing a payment
// check, help cases, and return requests. The lane is derived; the owner,
// next action and due date come from work_queue_items.
// ---------------------------------------------------------------------------

export type QueueItem = {
  subject_type: QueueSubjectType;
  subject_id: string;
  lane: QueueLane;
  title: string;
  detail: string;
  customer: string;
  order_id: string | null;
  created_at: string;
  owner_id: string | null;
  owner_email: string | null;
  next_action: string | null;
  due_at: string | null;
  overdue: boolean;
};

export async function getAdminWorkQueue(user: CurrentUser) {
  requireBackoffice(user, "queue");

  const [orders, helpCases, returnRequests, assignments, admins] =
    await Promise.all([
      selectOrders(user, { limit: 200 }),
      selectHelpCases(),
      selectReturnRequests(),
      selectWorkQueueItems(),
      selectAdminProfiles(),
    ]);

  const adminEmailById = new Map(admins.map((profile) => [profile.id, profile.email]));
  const assignmentByKey = new Map(
    assignments.map((row) => [`${row.subject_type}:${row.subject_id}`, row])
  );
  const now = Date.now();

  function decorate(
    subjectType: QueueSubjectType,
    subjectId: string,
    lane: QueueLane,
    title: string,
    detail: string,
    customer: string,
    orderId: string | null,
    createdAt: string
  ): QueueItem {
    const assignment = assignmentByKey.get(`${subjectType}:${subjectId}`);

    return {
      subject_type: subjectType,
      subject_id: subjectId,
      lane,
      title,
      detail,
      customer,
      order_id: orderId,
      created_at: createdAt,
      owner_id: assignment?.owner_id ?? null,
      owner_email: assignment?.owner_id
        ? adminEmailById.get(assignment.owner_id) ?? null
        : null,
      next_action: assignment?.next_action ?? null,
      due_at: assignment?.due_at ?? null,
      overdue: isOverdue(assignment?.due_at, now),
    };
  }

  const items: QueueItem[] = [];

  for (const order of orders) {
    const lane = queueLane({
      type: "order",
      status: order.status,
      payment_method: order.payment_method,
      payment_verification_status: order.payment_verification_status,
      hasFailedDelivery: (order.delivery_events ?? []).some(
        (event) => event.stage === "delivery_failed"
      ),
    });
    if (!lane) continue;

    items.push(
      decorate(
        "order",
        order.id,
        lane,
        `Order #${order.id.slice(0, 8).toUpperCase()}`,
        lane === "awaiting_payment_check"
          ? `${order.payment_method} · ${(order.payment_slips ?? []).length} slip(s) uploaded`
          : "Courier could not hand the order over",
        user.role === "staff" ? order.shipping_name : order.profiles?.email ?? order.shipping_name,
        order.id,
        order.created_at
      )
    );
  }

  for (const helpCase of helpCases) {
    const lane = queueLane({
      type: "help_case",
      topic: helpCase.topic,
      status: helpCase.status,
    });
    if (!lane) continue;

    items.push(
      decorate(
        "help_case",
        helpCase.id,
        lane,
        `Help: ${helpCase.topic.replaceAll("_", " ")}`,
        helpCase.summary.slice(0, 160),
        user.role === "staff" ? helpCase.profiles?.full_name ?? "Customer" : helpCase.profiles?.email ?? "Customer",
        helpCase.order_id,
        helpCase.created_at
      )
    );
  }

  for (const request of returnRequests) {
    const lane = queueLane({ type: "return_request", status: request.status });
    if (!lane) continue;

    items.push(
      decorate(
        "return_request",
        request.id,
        lane,
        `Return: ${request.order_items?.products?.name ?? "item"} × ${request.quantity}`,
        `${request.status.replaceAll("_", " ")} · wants ${request.preferred_resolution}`,
        user.role === "staff" ? request.profiles?.full_name ?? "Customer" : request.profiles?.email ?? "Customer",
        request.order_id,
        request.created_at
      )
    );
  }

  // Overdue first, then the oldest deadline, then the oldest case.
  items.sort((left, right) => {
    if (left.overdue !== right.overdue) return left.overdue ? -1 : 1;
    if (left.due_at && right.due_at) return Date.parse(left.due_at) - Date.parse(right.due_at);
    if (left.due_at) return -1;
    if (right.due_at) return 1;
    return Date.parse(left.created_at) - Date.parse(right.created_at);
  });

  return {
    items,
    admins: admins.filter(profile => canUseAdminPanel(profile.role, profile.staff_permissions, "queue")).map((profile) => ({
      id: profile.id,
      email: profile.email,
      full_name: profile.full_name,
    })),
  };
}

export async function assignWorkItem(
  user: CurrentUser,
  input: {
    subject_type: QueueSubjectType;
    subject_id: string;
    owner_id?: string | null;
    next_action?: string | null;
    due_at?: string | null;
  }
) {
  requireBackoffice(user, "queue");
  if (input.owner_id) {
    const owner = await selectProfileByIdService(input.owner_id);
    if (!owner || !canUseAdminPanel(owner.role, owner.staff_permissions, "queue")) {
      throw badRequest("Choose a staff member with Work Queue access.");
    }
  }

  return upsertWorkQueueItem({
    subject_type: input.subject_type,
    subject_id: input.subject_id,
    owner_id: input.owner_id ?? null,
    next_action: input.next_action?.trim() || null,
    due_at: input.due_at ?? null,
  });
}

export async function listStaffNotes(
  user: CurrentUser,
  subjectType: QueueSubjectType,
  subjectId: string
) {
  requireBackoffice(user, "queue");
  return selectStaffNotes(subjectType, subjectId);
}

/** Internal only: these never reach the customer's support thread. */
export async function addStaffNote(
  user: CurrentUser,
  input: { subject_type: QueueSubjectType; subject_id: string; body: string }
) {
  requireBackoffice(user, "queue");

  return insertStaffNote({
    subject_type: input.subject_type,
    subject_id: input.subject_id,
    author_id: user.id,
    body: input.body.trim(),
  });
}

/** Approve, ask for more information, or decline with a reason. */
export async function decideReturnRequest(
  user: CurrentUser,
  requestId: string,
  input: {
    decision: "approve" | "more_info" | "decline";
    resolution_granted?: ReturnResolution | null;
    note?: string | null;
  }
) {
  requireAdmin(user);

  const existing = await selectReturnRequestById(requestId);
  if (!existing) throw notFound("Return request not found.");
  const canDecide =
    ["requested", "more_info_needed"].includes(existing.status) ||
    (existing.status === "declined" && Boolean(existing.review_requested_at));
  if (!canDecide) {
    throw conflict("This return has already been decided. Use the next refund step instead.");
  }

  const status =
    input.decision === "approve"
      ? "approved"
      : input.decision === "more_info"
        ? "more_info_needed"
        : "declined";

  const updated = await updateReturnRequestService(requestId, {
    status,
    resolution_granted:
      input.decision === "approve"
        ? input.resolution_granted ?? existing.preferred_resolution
        : null,
    admin_decision_note: input.note?.trim() || null,
    decided_by: user.id,
    decided_at: new Date().toISOString(),
    // A fresh decision answers any pending "please look again".
    review_requested_at: null,
  });

  await insertAuditLog({
    actor_id: user.id,
    action: `return_request.${status}`,
    target_type: "return_request",
    target_id: requestId,
    previous_data: { status: existing.status },
    new_data: {
      status,
      resolution_granted: updated?.resolution_granted ?? null,
      note: input.note ?? null,
    },
  });

  return updated;
}

/**
 * Moves an approved return along its own ladder, so a single faulty item can
 * be collected, inspected and settled without touching the order-level return
 * workflow used for whole-order returns.
 */
type RefundStage = "collected" | "inspected" | "refund_approved" | "completed";

const RETURN_STAGE_ORDER: Record<Exclude<RefundStage, "completed">, string> = {
  collected: "approved",
  inspected: "collected",
  refund_approved: "inspected",
};

export async function advanceItemReturn(
  user: CurrentUser,
  requestId: string,
  input: {
    stage: RefundStage;
    note?: string | null;
    refund_amount?: number | null;
    refund_method?: RefundMethod | null;
    refund_reference?: string | null;
  }
) {
  requireAdmin(user);

  const existing = await selectReturnRequestById(requestId);
  if (!existing) throw notFound("Return request not found.");

  const resolution = existing.resolution_granted ?? existing.preferred_resolution;
  const requiredPrevious = input.stage === "completed"
    ? resolution === "refund" ? "refund_approved" : "inspected"
    : RETURN_STAGE_ORDER[input.stage];
  const validPrevious = input.stage === "completed" && resolution !== "refund"
    ? existing.status === "inspected" || existing.status === "refund_approved"
    : existing.status === requiredPrevious;

  if (input.stage === "refund_approved" && resolution !== "refund") {
    throw conflict("Only a refund request can be marked refund approved.");
  }
  if (!validPrevious) {
    throw conflict(
      `This return must be ${requiredPrevious} before it can be marked ${input.stage}.`
    );
  }

  // Money must be traceable. A refund marked as sent with nothing to trace it
  // by is exactly the dispute this whole tracker exists to prevent, so the
  // reference is required rather than merely encouraged.
  const reference = (input.refund_reference ?? existing.refund_reference ?? "").trim();

  const maximumRefund = existing.order_items
    ? existing.order_items.unit_price * existing.quantity
    : null;
  const approvedAmount = input.refund_amount ?? existing.refund_amount ?? null;

  if (input.stage === "refund_approved" && (!approvedAmount || approvedAmount <= 0)) {
    throw badRequest("Enter a valid refund amount before approving the refund.");
  }
  if (
    input.stage === "refund_approved" &&
    maximumRefund !== null &&
    approvedAmount !== null &&
    approvedAmount > maximumRefund
  ) {
    throw badRequest(
      `Refund amount cannot be more than MMK ${maximumRefund.toLocaleString("en-US")} for this returned item.`
    );
  }

  if (input.stage === "completed" && resolution === "refund" && !reference) {
    throw badRequest(
      "Enter the bank, wallet or cash payment reference before marking the refund as sent."
    );
  }

  const now = new Date().toISOString();
  const updated = await updateReturnRequestService(requestId, {
    status: input.stage,
    admin_decision_note: input.note?.trim() || existing.admin_decision_note,
    decided_by: user.id,
    decided_at: now,
    // Authorising the refund records what was agreed; sending it records when
    // the money actually left and how to trace it.
    ...(input.stage === "refund_approved"
      ? {
          refund_approved_at: now,
          refund_amount: approvedAmount,
          refund_method: input.refund_method ?? existing.refund_method ?? null,
        }
      : {}),
    ...(input.stage === "completed" && resolution === "refund"
      ? {
          refund_sent_at: now,
          refund_reference: reference,
          // The money is out, so a promised date is no longer outstanding.
          delay_reason: null,
        }
      : {}),
  });

  await insertAuditLog({
    actor_id: user.id,
    action: `return_request.${input.stage}`,
    target_type: "return_request",
    target_id: requestId,
    previous_data: { status: existing.status },
    new_data: { status: input.stage },
  });

  return updated;
}

/**
 * Sets the refund date the customer sees, and the plain explanation shown
 * whenever that date moves. Deliberately does not change the status: a date
 * can be promised or corrected at any point in the ladder.
 */
export async function updateRefundPlan(
  user: CurrentUser,
  requestId: string,
  input: { expected_refund_at?: string | null; delay_reason?: string | null }
) {
  requireAdmin(user);

  const existing = await selectReturnRequestById(requestId);
  if (!existing) throw notFound("Return request not found.");

  // Moving a date the customer has already been given without saying why is
  // exactly the silence this tracker exists to remove.
  const movingAnExistingDate =
    Boolean(existing.expected_refund_at) &&
    Boolean(input.expected_refund_at) &&
    input.expected_refund_at !== existing.expected_refund_at;

  if (movingAnExistingDate && !(input.delay_reason ?? "").trim()) {
    throw badRequest(
      "Explain the delay: the customer has already been given the earlier date."
    );
  }

  return updateReturnRequestService(requestId, {
    expected_refund_at: input.expected_refund_at ?? null,
    delay_reason: input.delay_reason?.trim() || null,
  });
}

/** The customer disagrees with a decline and asks for a second look. */
export async function requestReturnReview(
  user: CurrentUser,
  requestId: string,
  note: string
) {
  const existing = await selectReturnRequestById(requestId);
  if (!existing || existing.customer_id !== user.id) {
    throw notFound("Return request not found.");
  }
  if (existing.status !== "declined" && existing.status !== "more_info_needed") {
    throw conflict("Another review can only be requested after a decision.");
  }
  if (existing.review_requested_at) {
    throw conflict("We are already looking at this again.");
  }

  return updateReturnRequestService(requestId, {
    review_requested_at: new Date().toISOString(),
    review_request_note: note.trim(),
    // Back into the queue as work for staff, not as a closed decision.
    status: "requested",
  });
}

export async function resolveOrderRequest(
  user: CurrentUser,
  id: string,
  input: {
    request_type: "cancellation" | "return";
    decision: "approve" | "reject";
    admin_note?: string | null;
  }
) {
  requireAdmin(user);
  const existing = await selectOrderById(user, id);
  if (!existing) return null;

  try {
    await resolveOrderActionRpc({
      actor_id: user.id,
      order_id: id,
      request_type: input.request_type,
      decision: input.decision,
      admin_note: input.admin_note ?? null,
    });
  } catch (error) {
    throw mapOrderLifecycleError(error);
  }

  // Approving a customer's cancellation restocks the database inside
  // resolve_order_action(); mirror that into the workbook.
  if (input.request_type === "cancellation" && input.decision === "approve") {
    await restoreSheetStockForCancelledOrder(user.id, existing);
  }

  const updated = await selectOrderById(user, id);
  return updated ? orderResponse(updated) : null;
}

function mapOrderLifecycleError(error: unknown) {
  const message = error instanceof Error ? error.message : "";

  if (message.includes("ORDER_NOT_FOUND")) return notFound("Order not found.");
  if (message.includes("CANCELLATION_NOT_ALLOWED")) {
    return conflict(
      "Cancellation is only available while an order is pending or confirmed."
    );
  }
  if (message.includes("RETURN_NOT_ALLOWED")) {
    return conflict("A return can only be requested after delivery.");
  }
  if (message.includes("RETURN_WINDOW_EXPIRED")) {
    return conflict("The 7-day return request window has expired.");
  }
  if (message.includes("INVALID_RETURN_REASON")) {
    return badRequest("Choose a valid return reason.");
  }
  if (message.includes("INVALID_PICKUP_METHOD")) {
    return badRequest("Choose courier pickup or store drop-off.");
  }
  if (message.includes("PICKUP_ADDRESS_REQUIRED")) {
    return badRequest("Enter the address where the courier should collect the item.");
  }
  if (message.includes("ADMIN_CANCELLATION_NOT_ALLOWED")) {
    return conflict("Only pending or confirmed orders can be cancelled by an administrator.");
  }
  if (message.includes("PAYMENT_REVIEW_REQUIRED")) {
    return conflict("Check and verify the customer's payment before cancelling a prepaid order.");
  }
  if (message.includes("RETURN_NOT_APPROVED")) {
    return conflict("Approve the return before scheduling pickup.");
  }
  if (message.includes("PICKUP_DATE_REQUIRED")) {
    return badRequest("Choose a pickup or drop-off date.");
  }
  if (message.includes("RETURN_NOT_READY_FOR_RECEIPT")) {
    return conflict("This return is not ready to be marked as received.");
  }
  if (message.includes("INSPECTION_DECISION_REQUIRED")) {
    return badRequest("Record whether the returned item can be restocked.");
  }
  if (message.includes("RETURN_NOT_RECEIVED")) {
    return conflict("Inspect and receive the returned item before recording a refund.");
  }
  if (message.includes("INVALID_REFUND_METHOD")) {
    return badRequest("Choose a valid refund method.");
  }
  if (message.includes("INVALID_REFUND_AMOUNT")) {
    return badRequest("Refund amount must be between 0 and the order total.");
  }
  if (message.includes("REQUEST_ALREADY_PENDING")) {
    return conflict("This request is already waiting for administrator review.");
  }
  if (message.includes("REQUEST_NOT_PENDING")) {
    return conflict("This request is no longer waiting for review.");
  }

  return error instanceof Error
    ? error
    : new Error("Unable to update the order request.");
}

const MAX_SUPPORT_MESSAGE_LENGTH = 1000;

// Matches the `support-uploads` bucket, which rejects anything else anyway.
const SUPPORT_ATTACHMENT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
export const MAX_SUPPORT_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** `allowEmpty` is for messages that carry a photo or a product reference
 *  instead of words -- sending just a picture is a normal thing to do. */
function cleanSupportMessage(value: unknown, allowEmpty = false) {
  const message = typeof value === "string" ? value.trim() : "";

  if (!message && allowEmpty) return "";

  if (!message || message.length > MAX_SUPPORT_MESSAGE_LENGTH) {
    throw badRequest(
      `Message must be between 1 and ${MAX_SUPPORT_MESSAGE_LENGTH} characters.`
    );
  }

  return message;
}

function supportConversationResponse(
  conversation: SupportConversationRow,
  hideContact = false
) {
  return {
    id: conversation.id,
    customer_id: conversation.customer_id,
    assigned_admin_id: conversation.assigned_admin_id,
    status: conversation.status,
    last_message_at: conversation.last_message_at,
    last_message_preview: conversation.last_message_preview,
    last_sender_role: conversation.last_sender_role,
    needs_reply: conversation.last_sender_role === "customer",
    created_at: conversation.created_at,
    customer: {
      email: hideContact ? "Customer" : conversation.profiles?.email ?? "Unknown customer",
      full_name: conversation.profiles?.full_name ?? null,
    },
  };
}

function supportMessageResponse(message: SupportMessageRow) {
  return {
    id: message.id,
    conversation_id: message.conversation_id,
    sender_id: message.sender_id,
    sender_role: message.sender_role,
    body: message.body,
    created_at: message.created_at,
    attachment_url: null as string | null,
    attachment_type: message.attachment_type ?? null,
    product: null as
      | { id: number; name: string; brand: string; price: number; image: string }
      | null,
  };
}

/**
 * Resolves a whole conversation at once: one product query for every referenced
 * product, and the attachment signatures in parallel.
 *
 * Chat photos live in a PRIVATE bucket, so the browser never receives an object
 * path -- only a short-lived signed URL it can actually load.
 */
async function supportMessagesResponse(messages: SupportMessageRow[]) {
  const productIds = [
    ...new Set(
      messages
        .map((message) => message.product_id)
        .filter((id): id is number => typeof id === "number")
    ),
  ];

  const [productRows, signedUrls] = await Promise.all([
    productIds.length ? selectProductsByIdsService(productIds) : Promise.resolve([]),
    Promise.all(
      messages.map((message) =>
        message.attachment_path
          ? createSupportAttachmentSignedUrl(message.attachment_path)
          : Promise.resolve(null)
      )
    ),
  ]);

  const productsById = new Map(
    productRows.map((row) => {
      const product = mapProductRow(row);
      return [
        product.id,
        {
          id: product.id,
          name: product.name,
          brand: product.brand,
          price: product.price,
          image: product.image,
        },
      ] as const;
    })
  );

  return messages.map((message, index) => ({
    ...supportMessageResponse(message),
    attachment_url: signedUrls[index],
    product:
      typeof message.product_id === "number"
        ? productsById.get(message.product_id) ?? null
        : null,
  }));
}

function mapSupportError(error: unknown) {
  const message = error instanceof Error ? error.message : "";

  if (
    message.includes("support_conversations") ||
    message.includes("support_messages")
  ) {
    // The original table forbade an empty body, which blocks photo-only
    // messages. Say exactly which file fixes it instead of a generic 500.
    if (message.includes("support_messages_body_check")) {
      return serviceUnavailable(
        "Sending a photo without text is blocked by an old database rule. Run supabase/migrations/2026-09-13-support-message-empty-body.sql in the Supabase SQL Editor."
      );
    }

    if (
      message.includes("schema cache") ||
      message.includes("does not exist") ||
      message.includes("Could not find")
    ) {
      return serviceUnavailable(
        "Live chat database setup is incomplete. Run the files in supabase/migrations/ in the Supabase SQL Editor."
      );
    }
  }

  return error instanceof Error
    ? error
    : new Error("Unable to load live support chat.");
}

export async function getCustomerSupportConversation(user: CurrentUser) {
  if (user.role === "admin" || user.role === "staff") {
    throw forbidden("Back-office accounts must use the Live Chat staff inbox.");
  }

  try {
    const conversation = await selectSupportConversationByCustomer(user.id);

    if (!conversation) {
      return { conversation: null, messages: [] };
    }

    const [messages] = await Promise.all([
      selectSupportMessages(conversation.id),
      updateSupportConversation(conversation.id, {
        customer_last_read_at: new Date().toISOString(),
      }),
    ]);

    return {
      conversation: supportConversationResponse(conversation),
      messages: await supportMessagesResponse(messages),
    };
  } catch (error) {
    throw mapSupportError(error);
  }
}

export async function sendCustomerSupportMessage(
  user: CurrentUser,
  value: unknown,
  extras: {
    attachment?: { bytes: ArrayBuffer; contentType: string; fileName: string } | null;
    productId?: number | null;
  } = {}
) {
  if (user.role === "admin" || user.role === "staff") {
    throw forbidden("Back-office accounts must use the Live Chat staff inbox.");
  }

  const { attachment = null, productId = null } = extras;
  // A photo or a product reference is content in its own right, so the text
  // may be empty when one of them is present.
  const body = cleanSupportMessage(value, Boolean(attachment || productId));

  if (attachment) {
    if (!SUPPORT_ATTACHMENT_TYPES.has(attachment.contentType)) {
      throw badRequest("Attach a JPG, PNG or WebP photo.");
    }

    if (attachment.bytes.byteLength <= 0 ||
        attachment.bytes.byteLength > MAX_SUPPORT_ATTACHMENT_BYTES) {
      throw badRequest("The photo must be 5 MB or smaller.");
    }
  }

  if (productId !== null && (!Number.isInteger(productId) || productId <= 0)) {
    throw badRequest("That product is not valid.");
  }

  try {
    const conversation = await ensureSupportConversation(user.id);

    if (!conversation) {
      throw new Error("Unable to create a support conversation.");
    }

    let attachmentPath: string | null = null;

    if (attachment) {
      const safeName =
        attachment.fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-100) || "photo";
      // Scoped by account id so one customer's uploads are trivially separable.
      attachmentPath = `${user.id}/${randomUUID()}-${safeName}`;
      await uploadSupportAttachment(
        attachmentPath,
        attachment.bytes,
        attachment.contentType
      );
    }

    await insertSupportMessage({
      conversation_id: conversation.id,
      sender_id: user.id,
      sender_role: "customer",
      body,
      attachment_path: attachmentPath,
      attachment_type: attachment?.contentType ?? null,
      product_id: productId,
    });

    return getCustomerSupportConversation(user);
  } catch (error) {
    throw mapSupportError(error);
  }
}

// ---------------------------------------------------------------------------
// Administrator presence ("online" / "back in 20 minutes")
// ---------------------------------------------------------------------------

const OFFLINE_PRESENCE = {
  status: "offline" as AdminPresenceRow["status"],
  message: null as string | null,
  back_at: null as string | null,
  updated_at: null as string | null,
};

/** Readable by anyone, including signed-out visitors: the storefront shows
 *  whether anybody is there BEFORE a customer starts typing. Falls back to
 *  "offline" when the migration has not been run, rather than erroring. */
export async function getAdminPresence() {
  try {
    const row = await selectAdminPresenceService();

    if (!row) return OFFLINE_PRESENCE;

    return {
      status: row.status,
      message: row.message,
      back_at: row.back_at,
      updated_at: row.updated_at,
    };
  } catch {
    return OFFLINE_PRESENCE;
  }
}

export async function setAdminPresence(
  user: CurrentUser,
  input: {
    status: AdminPresenceRow["status"];
    message?: string;
    back_in_minutes?: number | null;
  }
) {
  requireBackoffice(user, "support");

  const backAt = input.back_in_minutes
    ? new Date(Date.now() + input.back_in_minutes * 60_000).toISOString()
    : null;

  const row = await updateAdminPresenceService({
    status: input.status,
    message: input.message?.trim() || null,
    back_at: backAt,
    updated_by: user.id,
  });

  if (!row) {
    throw serviceUnavailable(
      "Admin presence is not set up yet. Run supabase/migrations/2026-09-13-support-attachments-and-admin-presence.sql in the Supabase SQL Editor."
    );
  }

  return {
    status: row.status,
    message: row.message,
    back_at: row.back_at,
    updated_at: row.updated_at,
  };
}

export async function listAdminSupportConversations(user: CurrentUser) {
  requireBackoffice(user, "support");

  try {
    return (await selectSupportConversations()).map(
      (conversation) => supportConversationResponse(conversation, user.role === "staff")
    );
  } catch (error) {
    throw mapSupportError(error);
  }
}

export async function getAdminSupportConversation(
  user: CurrentUser,
  conversationId: string
) {
  requireBackoffice(user, "support");

  try {
    const conversation = await selectSupportConversationById(conversationId);

    if (!conversation) {
      throw notFound("Support conversation not found.");
    }

    const [messages] = await Promise.all([
      selectSupportMessages(conversation.id),
      updateSupportConversation(conversation.id, {
        admin_last_read_at: new Date().toISOString(),
      }),
    ]);

    return {
      conversation: supportConversationResponse(conversation, user.role === "staff"),
      messages: await supportMessagesResponse(messages),
    };
  } catch (error) {
    throw mapSupportError(error);
  }
}

export async function sendAdminSupportMessage(
  user: CurrentUser,
  conversationId: string,
  value: unknown
) {
  requireBackoffice(user, "support");
  const body = cleanSupportMessage(value);

  try {
    const conversation = await selectSupportConversationById(conversationId);

    if (!conversation) {
      throw notFound("Support conversation not found.");
    }

    await insertSupportMessage({
      conversation_id: conversation.id,
      sender_id: user.id,
      sender_role: "admin",
      body,
    });
    await notifySupportReply(conversation.customer_id);

    if (!conversation.assigned_admin_id) {
      await updateSupportConversation(conversation.id, {
        assigned_admin_id: user.id,
      });
    }

    return getAdminSupportConversation(user, conversation.id);
  } catch (error) {
    throw mapSupportError(error);
  }
}

export async function setAdminSupportConversationStatus(
  user: CurrentUser,
  conversationId: string,
  status: SupportConversationStatus
) {
  requireBackoffice(user, "support");

  try {
    const existing = await selectSupportConversationById(conversationId);

    if (!existing) {
      throw notFound("Support conversation not found.");
    }

    const updated = await updateSupportConversation(conversationId, {
      status,
      assigned_admin_id: existing.assigned_admin_id ?? user.id,
    });

    await insertAuditLog({
      actor_id: user.id,
      action: `support.${status}`,
      target_type: "support_conversation",
      target_id: conversationId,
      previous_data: { status: existing.status },
      new_data: { status },
    });

    return updated ? supportConversationResponse(updated) : null;
  } catch (error) {
    throw mapSupportError(error);
  }
}

const ORDER_STATUSES: OrderRow["status"][] = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
];

export type AdminStats = {
  period: SalesPeriod;
  range: { start: string; end: string; label: string };
  products: { total: number; inStock: number; outOfStock: number };
  customers: { total: number };
  orders: { total: number; pending: number; previous: number; changePercent: number | null };
  revenue: { total: number; previous: number; changePercent: number | null };
  averageOrderValue: { total: number; previous: number; changePercent: number | null };
  itemsSold: { total: number; previous: number; changePercent: number | null };
  returns: { total: number };
  salesSeries: { label: string; value: number; orders: number }[];
  ordersByStatus: { status: OrderRow["status"]; count: number; value: number }[];
  topProducts: {
    productId: number;
    name: string;
    image: string | null;
    quantitySold: number;
  }[];
  recentOrders: ReturnType<typeof orderResponse>[];
};

/** What the dashboard's "needs attention today" strip counts. */
export type AttentionSummary = {
  /** Transfer slips uploaded and waiting for someone to check them. Admin only. */
  slipsToCheck: number;
  /** Transfer orders where the customer has not uploaded a slip yet. Admin only. */
  awaitingPayment: number;
  /** Verified orders waiting to be packed and handed to the courier. */
  toShip: number;
  /** Open returns, cancellation requests and refunds the shop must act on. Admin only. */
  openReturns: number;
  /** Cancelled prepaid orders whose refund still has to be sent. Admin only. */
  refundsToSend: number;
};

/**
 * Counts, computed on the server from the live tables (not from whatever page
 * of orders a browser happens to hold). Staff only see what they can act on:
 * the number of orders to pack and ship.
 */
export async function getAttentionSummary(user: CurrentUser): Promise<AttentionSummary> {
  requireBackoffice(user, "dashboard");

  const orders = await selectAttentionOrdersService();
  const toShip = orders.filter((order) => order.status === "confirmed").length;

  if (user.role !== "admin") {
    return { slipsToCheck: 0, awaitingPayment: 0, toShip, openReturns: 0, refundsToSend: 0 };
  }

  const prepaidWaiting = orders.filter(
    (order) =>
      order.status === "pending" &&
      (order.payment_method === "bank_transfer" || order.payment_method === "mmqr") &&
      (order.payment_verification_status ?? "pending") === "pending"
  );
  const withSlips = await selectOrderIdsWithSlipsService(prepaidWaiting.map((order) => order.id)).catch(
    () => new Set<string>()
  );
  const slipsToCheck = prepaidWaiting.filter((order) => withSlips.has(order.id)).length;

  // The old order-level return flow and the newer per-item returns are both live.
  const legacyOpen = orders.filter(
    (order) =>
      order.cancellation_request_status === "requested" ||
      ["requested", "approved", "pickup_scheduled", "received"].includes(order.return_request_status ?? "none")
  ).length;
  const itemReturns = await countOpenItemReturnsService().catch(() => 0);

  return {
    slipsToCheck,
    awaitingPayment: prepaidWaiting.length - slipsToCheck,
    toShip,
    openReturns: legacyOpen + itemReturns,
    refundsToSend: orders.filter((order) => order.cancellation_refund_status === "pending").length,
  };
}

export type SalesPeriod = "week" | "month" | "quarter" | "year";

function percentChange(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function salesPeriodRange(period: SalesPeriod, now = new Date()) {
  const end = new Date(now);
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === "week") start.setUTCDate(start.getUTCDate() - 6);
  if (period === "month") start.setUTCDate(1);
  if (period === "quarter") start.setUTCMonth(Math.floor(now.getUTCMonth() / 3) * 3, 1);
  if (period === "year") start.setUTCMonth(0, 1);
  const previousEnd = new Date(start.getTime() - 1);
  const previousStart = new Date(start.getTime() - (end.getTime() - start.getTime()));
  const label = period === "week"
    ? `${start.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} – ${end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`
    : period === "month"
      ? end.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
      : period === "quarter"
        ? `Q${Math.floor(end.getUTCMonth() / 3) + 1} ${end.getUTCFullYear()}`
        : String(end.getUTCFullYear());
  return { start, end, previousStart, previousEnd, label };
}

function inRange(date: string, start: Date, end: Date) {
  const value = Date.parse(date);
  return value >= start.getTime() && value <= end.getTime();
}

function salesSeries(
  orders: Array<Pick<OrderRow, "created_at" | "total_amount">>,
  period: SalesPeriod,
  start: Date,
  end: Date
) {
  const buckets = new Map<string, { label: string; value: number; orders: number }>();
  const cursor = new Date(start);
  const monthly = period === "quarter" || period === "year";
  while (cursor <= end) {
    const key = monthly
      ? `${cursor.getUTCFullYear()}-${cursor.getUTCMonth()}`
      : cursor.toISOString().slice(0, 10);
    buckets.set(key, {
      label: cursor.toLocaleDateString("en-US", monthly
        ? { month: "short", timeZone: "UTC" }
        : { month: "short", day: "numeric", timeZone: "UTC" }),
      value: 0,
      orders: 0,
    });
    if (monthly) cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  for (const order of orders) {
    const date = new Date(order.created_at);
    const key = monthly
      ? `${date.getUTCFullYear()}-${date.getUTCMonth()}`
      : date.toISOString().slice(0, 10);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.value += Number(order.total_amount || 0);
      bucket.orders += 1;
    }
  }
  return [...buckets.values()];
}

export async function getAdminStats(
  user: CurrentUser,
  period: SalesPeriod = "month"
): Promise<AdminStats> {
  requireBackoffice(user, "dashboard");
  const databaseToken = user.role === "staff" ? undefined : user.accessToken;

  const [
    totalProducts,
    inStockProducts,
    outOfStockProducts,
    totalCustomers,
    orderStats,
    orderItemStats,
    recentOrdersRaw,
  ] = await Promise.all([
    countProducts(),
    countProducts("In Stock"),
    countProducts("Out of Stock"),
    countCustomers(),
    selectOrderStats(databaseToken),
    selectOrderItemStats(databaseToken),
    canUseAdminPanel(user.role, user.profile?.staff_permissions, "orders")
      ? selectOrders(user, { limit: 5 }) : Promise.resolve([]),
  ]);

  const range = salesPeriodRange(period);
  const selectedOrders = orderStats.filter((order) => inRange(order.created_at, range.start, range.end));
  const previousOrders = orderStats.filter((order) => inRange(order.created_at, range.previousStart, range.previousEnd));
  const activeOrders = selectedOrders.filter(
    (order) => order.status !== "cancelled" && order.status !== "returned"
  );
  const previousActiveOrders = previousOrders.filter(
    (order) => order.status !== "cancelled" && order.status !== "returned"
  );
  const totalRevenue = activeOrders.reduce(
    (sum, order) => sum + Number(order.total_amount || 0),
    0
  );
  const previousRevenue = previousActiveOrders.reduce(
    (sum, order) => sum + Number(order.total_amount || 0), 0
  );

  const ordersByStatus = ORDER_STATUSES.map((status) => {
    const matching = selectedOrders.filter((order) => order.status === status);

    return {
      status,
      count: matching.length,
      value: matching.reduce((sum, order) => sum + Number(order.total_amount || 0), 0),
    };
  });

  const productSales = new Map<
    number,
    { name: string; image: string | null; quantitySold: number }
  >();

  const selectedItems = orderItemStats.filter((item) =>
    item.orders &&
    item.orders.status !== "cancelled" &&
    item.orders.status !== "returned" &&
    inRange(item.orders.created_at, range.start, range.end)
  );
  const previousItems = orderItemStats.filter((item) =>
    item.orders &&
    item.orders.status !== "cancelled" &&
    item.orders.status !== "returned" &&
    inRange(item.orders.created_at, range.previousStart, range.previousEnd)
  );

  for (const item of selectedItems) {
    const existing = productSales.get(item.product_id);
    const name = item.products?.name ?? `Product #${item.product_id}`;
    const image = item.products?.image ?? null;

    if (existing) {
      existing.quantitySold += item.quantity;
    } else {
      productSales.set(item.product_id, { name, image, quantitySold: item.quantity });
    }
  }

  const topProducts = Array.from(productSales.entries())
    .map(([productId, data]) => ({ productId, ...data }))
    .sort((a, b) => b.quantitySold - a.quantitySold)
    .slice(0, 5);

  return {
    period,
    range: { start: range.start.toISOString(), end: range.end.toISOString(), label: range.label },
    products: {
      total: totalProducts,
      inStock: inStockProducts,
      outOfStock: outOfStockProducts,
    },
    customers: { total: totalCustomers },
    orders: {
      total: activeOrders.length,
      pending: selectedOrders.filter((order) => order.status === "pending").length,
      previous: previousActiveOrders.length,
      changePercent: percentChange(activeOrders.length, previousActiveOrders.length),
    },
    revenue: {
      total: totalRevenue,
      previous: previousRevenue,
      changePercent: percentChange(totalRevenue, previousRevenue),
    },
    averageOrderValue: {
      total: activeOrders.length ? Math.round(totalRevenue / activeOrders.length) : 0,
      previous: previousActiveOrders.length ? Math.round(previousRevenue / previousActiveOrders.length) : 0,
      changePercent: percentChange(
        activeOrders.length ? totalRevenue / activeOrders.length : 0,
        previousActiveOrders.length ? previousRevenue / previousActiveOrders.length : 0
      ),
    },
    itemsSold: {
      total: selectedItems.reduce((sum, item) => sum + item.quantity, 0),
      previous: previousItems.reduce((sum, item) => sum + item.quantity, 0),
      changePercent: percentChange(
        selectedItems.reduce((sum, item) => sum + item.quantity, 0),
        previousItems.reduce((sum, item) => sum + item.quantity, 0)
      ),
    },
    returns: { total: selectedOrders.filter((order) => order.status === "returned").length },
    salesSeries: salesSeries(activeOrders, period, range.start, range.end),
    ordersByStatus,
    topProducts,
    recentOrders: recentOrdersRaw.map((order) =>
      user.role === "staff" ? staffOrderResponse(order) : orderResponse(order)
    ),
  };
}

export async function getMonthlySalesReport(user: CurrentUser, month: string) {
  requireBackoffice(user, "dashboard");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest("Choose a valid report month.");
  const [year, monthNumber] = month.split("-").map(Number);
  const start = new Date(Date.UTC(year, monthNumber - 1, 1));
  const end = new Date(Date.UTC(year, monthNumber, 1));
  const orders = await selectSalesReportOrders(start.toISOString(), end.toISOString());
  const active = orders.filter((order) => order.status !== "cancelled" && order.status !== "returned");
  return {
    month,
    label: start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    generatedAt: new Date().toISOString(),
    summary: {
      revenue: active.reduce((sum, order) => sum + Number(order.total_amount || 0), 0),
      orders: active.length,
      averageOrderValue: active.length
        ? Math.round(active.reduce((sum, order) => sum + Number(order.total_amount || 0), 0) / active.length)
        : 0,
      itemsSold: active.reduce((sum, order) => sum + (order.order_items ?? []).reduce((itemSum, item) => itemSum + item.quantity, 0), 0),
      cancelled: orders.filter((order) => order.status === "cancelled").length,
      returned: orders.filter((order) => order.status === "returned").length,
    },
    orders,
  };
}
