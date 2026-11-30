import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("../app/lib/sheet-photo-sync", () => ({ syncSheetPhotos: vi.fn() }));
vi.mock("../app/lib/backend", () => ({
  authenticate: vi.fn(async () => ({ id: "admin-1", role: "admin" })),
}));
vi.mock("../app/lib/admin-audit", () => ({ recordAdminAction: vi.fn() }));

vi.mock("../app/lib/google-sheets", async (importOriginal) => {
  const original = await importOriginal<typeof import("../app/lib/google-sheets")>();
  return {
    ...original,
    fetchProductsSheet: vi.fn(),
    hasGoogleSheetsConfig: vi.fn(() => true),
    writePendingLaptopUnits: vi.fn(),
  };
});

vi.mock("../app/lib/supabase", async (importOriginal) => {
  const original = await importOriginal<typeof import("../app/lib/supabase")>();
  return {
    ...original,
    hasSheetPhotoSchema: vi.fn(),
    previewStockCorrections: vi.fn(),
    upsertProductionProducts: vi.fn(),
    syncSheetWholesale: vi.fn(),
    archiveRemovedProducts: vi.fn(),
    selectPendingLaptopSheetUnits: vi.fn(),
  };
});

import { fetchProductsSheet, writePendingLaptopUnits } from "../app/lib/google-sheets";
import { POST as postAdminSync } from "../app/api/admin/sync-products/route";
import {
  autoSyncIntervalMinutes,
  autoSyncStatus,
  isAuthorizedCronRequest,
  runAutomaticProductSync,
  runProductSync,
} from "../app/lib/product-sync";
import { withSheetStockLock } from "../app/lib/sheet-stock-lock";
import { syncSheetPhotos } from "../app/lib/sheet-photo-sync";
import {
  archiveRemovedProducts,
  hasSheetPhotoSchema,
  previewStockCorrections,
  syncSheetWholesale,
  selectPendingLaptopSheetUnits,
  upsertProductionProducts,
} from "../app/lib/supabase";

function sheet(quantity: number) {
  return {
    products: [{ sourceKey: "production:laptops:dell-3420", name: "Dell Latitude 3420", stockQuantity: quantity }],
    skippedRows: [],
    summary: { bySheet: [] },
    warnings: [],
    quantityColumns: { Laptops: 8, Accessories: 9, "PC Parts": 9 },
  } as never;
}

beforeEach(() => {
  // Fresh automatic-sync memory for every test.
  delete (globalThis as Record<string, unknown>).__aphroditeProductAutoSync;
  vi.mocked(fetchProductsSheet).mockReset().mockResolvedValue(sheet(2));
  vi.mocked(hasSheetPhotoSchema).mockReset().mockResolvedValue(true);
  vi.mocked(previewStockCorrections)
    .mockReset()
    .mockResolvedValue({ aboveSheet: [], removedFromSheet: [], heldBack: [] });
  vi.mocked(upsertProductionProducts).mockReset().mockResolvedValue([{ id: 14 }] as never);
  vi.mocked(archiveRemovedProducts).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(selectPendingLaptopSheetUnits).mockReset().mockResolvedValue([]);
  vi.mocked(writePendingLaptopUnits).mockReset().mockResolvedValue(undefined);
  vi.mocked(syncSheetPhotos).mockReset().mockResolvedValue({ changed: 0, warnings: [] });
});

describe("automatic sync", () => {
  it("keeps inventory sync available before the photo migration and backfills model keys after it", async () => {
    vi.mocked(hasSheetPhotoSchema).mockResolvedValue(false);

    const response = await postAdminSync(new NextRequest("http://localhost:3000/api/admin/sync-products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dryRun: false }),
    }));
    expect(response.status).toBe(200);
    const manual = await response.json();
    expect(manual).toMatchObject({ ok: true, count: 1 });
    expect(manual.warnings).toContainEqual(expect.stringContaining("20261130000000_sheet_model_photos.sql"));
    expect(upsertProductionProducts).toHaveBeenCalledWith(expect.any(Array), { includeSheetPhotoModel: false });
    expect(syncSheetPhotos).not.toHaveBeenCalled();

    expect((await runAutomaticProductSync()).lastResult).toBe("unchanged");
    vi.mocked(hasSheetPhotoSchema).mockResolvedValue(true);
    expect((await runAutomaticProductSync()).lastResult).toBe("synced");
    expect(upsertProductionProducts).toHaveBeenLastCalledWith(expect.any(Array), { includeSheetPhotoModel: true });
    expect(syncSheetPhotos).toHaveBeenCalledTimes(1);
  });

  it("retries reserved serial write-backs even when the sheet fingerprint has not changed", async () => {
    await runAutomaticProductSync();
    const pending = [{ key: "unit-1", code: "JET444", serialNumber: "MOCK-SN-020", row: 21, quantity: 0, pending_quantity: 0 }];
    vi.mocked(selectPendingLaptopSheetUnits).mockResolvedValue(pending);
    vi.mocked(writePendingLaptopUnits).mockRejectedValueOnce(new Error("Sheet unavailable"));
    expect((await runAutomaticProductSync()).lastResult).toBe("failed");
    expect((await runAutomaticProductSync()).lastResult).toBe("unchanged");
    expect(writePendingLaptopUnits).toHaveBeenCalledTimes(2);
    expect(writePendingLaptopUnits).toHaveBeenLastCalledWith(pending);
    expect(upsertProductionProducts).toHaveBeenCalledTimes(1);
  });

  it("replaces legacy laptop listings and syncs one-unit wholesale terms without bypassing new-unit deletion guards", async () => {
    const products = [{ sourceKey: "production:laptops:pool:model-1", sourceSheet: "Laptops", name: "Laptop", unitInventory: true, stockQuantity: 1, sheetWholesale: { unitPrice: 1800000, minQuantity: 1 } }];
    vi.mocked(fetchProductsSheet).mockResolvedValue(Object.assign({}, sheet(1), { products }) as never);
    const old = { id: 20, sourceKey: "production:laptops:old-model", sourceSheet: "Laptops", name: "Old laptop", websiteQuantity: 1, sheetQuantity: 0 };
    const oldTab = { ...old, id: 21, sourceKey: "production:laptops1:old-model", sourceSheet: "Laptops1" };
    const newUnit = { ...old, id: 22, sourceKey: "production:laptops:pool:missing-model" };
    const accessory = { ...old, id: 23, sourceKey: "production:accessories:mouse", sourceSheet: "Accessories" };
    vi.mocked(previewStockCorrections).mockResolvedValue({ aboveSheet: [], removedFromSheet: [], heldBack: [old, oldTab, newUnit, accessory] });
    const dryRun = await runProductSync({ dryRun: true });
    expect(dryRun.stockCorrections?.removedFromSheet).toEqual([old, oldTab]);
    expect(dryRun.stockCorrections?.heldBack).toEqual([newUnit, accessory]);
    expect(archiveRemovedProducts).not.toHaveBeenCalled();
    // Fresh preview, as the real read would return.
    vi.mocked(previewStockCorrections).mockResolvedValue({ aboveSheet: [], removedFromSheet: [], heldBack: [old, oldTab, newUnit, accessory] });
    await runProductSync({ dryRun: false });
    expect(archiveRemovedProducts).toHaveBeenCalledWith([old, oldTab]);
    expect(syncSheetWholesale).toHaveBeenCalledWith([{ source_key: products[0].sourceKey, unit_price: 1800000, min_quantity: 1 }]);
  });

  it("saves the sheet on the first check, then skips the database while the sheet is unchanged", async () => {
    expect((await runAutomaticProductSync()).lastResult).toBe("synced");
    expect((await runAutomaticProductSync()).lastResult).toBe("unchanged");
    expect(upsertProductionProducts).toHaveBeenCalledTimes(1);
    expect(fetchProductsSheet).toHaveBeenCalledTimes(2);
  });

  it("saves again as soon as the sheet changes", async () => {
    await runAutomaticProductSync();
    vi.mocked(fetchProductsSheet).mockResolvedValue(sheet(1));

    const status = await runAutomaticProductSync();

    expect(status.lastResult).toBe("synced");
    expect(upsertProductionProducts).toHaveBeenCalledTimes(2);
  });

  it("retries a photo warning and saves photo-only changes even when inventory is unchanged", async () => {
    const warning = "Photo row 3, column D could not be imported.";
    vi.mocked(syncSheetPhotos).mockResolvedValueOnce({ changed: 0, warnings: [warning] });
    vi.mocked(syncSheetPhotos).mockResolvedValueOnce({ changed: 1, warnings: [] });
    expect(await runAutomaticProductSync()).toMatchObject({ lastResult: "synced", photoWarnings: [warning] });
    expect(await runAutomaticProductSync()).toMatchObject({ lastResult: "synced", photoWarnings: [] });
    expect(await runAutomaticProductSync()).toMatchObject({ lastResult: "unchanged", photoWarnings: [] });
    expect(upsertProductionProducts).toHaveBeenCalledTimes(1);
    expect(syncSheetPhotos).toHaveBeenCalledTimes(3);
  });

  it("reports a failure and retries the same sheet on the next check", async () => {
    vi.mocked(upsertProductionProducts).mockRejectedValueOnce(new Error("Supabase is down"));

    const failed = await runAutomaticProductSync();
    expect(failed).toMatchObject({ lastResult: "failed", lastError: "Supabase is down", running: false });

    const retried = await runAutomaticProductSync();
    expect(retried).toMatchObject({ lastResult: "synced", lastError: null });
    expect(upsertProductionProducts).toHaveBeenCalledTimes(2);
  });

  it("does not redo a sheet the admin just synced by hand", async () => {
    await runProductSync({ dryRun: false });

    expect((await runAutomaticProductSync()).lastResult).toBe("unchanged");
    expect(upsertProductionProducts).toHaveBeenCalledTimes(1);
  });

  it("waits for a stock write already in progress before reading the sheet", async () => {
    let finishCheckout!: () => void;
    const checkout = withSheetStockLock(
      () => new Promise<void>((resolve) => { finishCheckout = resolve; })
    );

    const sync = runAutomaticProductSync();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchProductsSheet).not.toHaveBeenCalled();

    finishCheckout();
    await checkout;
    expect((await sync).lastResult).toBe("synced");
  });
});

describe("dry run", () => {
  it("never writes to the database", async () => {
    const report = await runProductSync({ dryRun: true });

    expect(report).toMatchObject({ dryRun: true, count: 1 });
    expect(upsertProductionProducts).not.toHaveBeenCalled();
    expect(archiveRemovedProducts).not.toHaveBeenCalled();
  });
});

describe("sheet stock lock", () => {
  it("runs tasks one at a time, and a failed task does not block the next", async () => {
    const events: string[] = [];
    const first = withSheetStockLock(async () => {
      events.push("first:start");
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push("first:end");
      throw new Error("sheet unreachable");
    });
    const second = withSheetStockLock(async () => {
      events.push("second");
      return "ok";
    });

    await expect(first).rejects.toThrow("sheet unreachable");
    await expect(second).resolves.toBe("ok");
    expect(events).toEqual(["first:start", "first:end", "second"]);
  });
});

describe("how often it runs", () => {
  const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

  it("checks every 3 minutes by default", () => {
    expect(autoSyncIntervalMinutes(env({}))).toBe(3);
  });

  it("can be changed or turned off", () => {
    expect(autoSyncIntervalMinutes(env({ SHEET_AUTO_SYNC_MINUTES: "5" }))).toBe(5);
    expect(autoSyncIntervalMinutes(env({ SHEET_AUTO_SYNC_MINUTES: "0" }))).toBeNull();
    expect(autoSyncIntervalMinutes(env({ SHEET_AUTO_SYNC_MINUTES: "soon" }))).toBe(3);
  });

  it("leaves the timer off on Cloud Run unless it is set explicitly", () => {
    expect(autoSyncIntervalMinutes(env({ K_SERVICE: "aphrodite-shop" }))).toBeNull();
    expect(
      autoSyncIntervalMinutes(env({ K_SERVICE: "aphrodite-shop", SHEET_AUTO_SYNC_MINUTES: "3" }))
    ).toBe(3);
  });
});

describe("scheduler authorization", () => {
  const secret = "a-long-random-cron-secret-value";

  it("accepts only the exact bearer secret", () => {
    expect(isAuthorizedCronRequest(`Bearer ${secret}`, secret)).toBe(true);
    expect(isAuthorizedCronRequest("Bearer wrong", secret)).toBe(false);
    expect(isAuthorizedCronRequest(null, secret)).toBe(false);
  });

  it("stays closed when no usable secret is configured", () => {
    expect(isAuthorizedCronRequest("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedCronRequest("Bearer short", "short")).toBe(false);
  });
});

describe("status shown in admin", () => {
  const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

  it("says the sync is scheduled when the scheduler secret is set, even before this server ran one", () => {
    const status = autoSyncStatus(env({ CRON_SECRET: "a-long-random-cron-secret-value" }));
    expect(status).toMatchObject({ scheduled: true, intervalMinutes: null, lastCheckAt: null });
  });

  it("is not scheduled without a usable secret", () => {
    expect(autoSyncStatus(env({})).scheduled).toBe(false);
    expect(autoSyncStatus(env({ CRON_SECRET: "short" })).scheduled).toBe(false);
  });
});
