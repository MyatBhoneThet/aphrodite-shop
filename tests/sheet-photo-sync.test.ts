import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchPhotoSheet, getGoogleDriveReadToken, parseProductionSheets } from "../app/lib/google-sheets";
import { PRODUCT_PLACEHOLDER, productPhotos } from "../app/lib/product-gallery";
import { syncSheetPhotos } from "../app/lib/sheet-photo-sync";
import { findProductPhotoObject, mapProductRow, saveSheetPhotoGalleries, uploadProductPhotoObject, type ProductRow } from "../app/lib/supabase";

vi.mock("../app/lib/google-sheets", async importOriginal => ({
  ...await importOriginal<typeof import("../app/lib/google-sheets")>(),
  fetchPhotoSheet: vi.fn(),
  getGoogleDriveReadToken: vi.fn(),
}));
vi.mock("../app/lib/supabase", async importOriginal => ({
  ...await importOriginal<typeof import("../app/lib/supabase")>(),
  findProductPhotoObject: vi.fn(),
  saveSheetPhotoGalleries: vi.fn(),
  uploadProductPhotoObject: vi.fn(),
}));

const MODEL = "lenovo-legion-5";
const FOLDER = "catalog-folder";
const PILOT = [{ photoModel: MODEL }];
const ADMIN = "https://shop.example/admin.png";
const EVENT_TIME = "2026-11-30T08:00:00.000Z";

function sheet(values: unknown[][]) {
  vi.mocked(fetchPhotoSheet).mockResolvedValue({ observedAt: EVENT_TIME, values });
}

function link(id: string) {
  return `https://drive.google.com/file/d/${id}/view?usp=sharing`;
}

function product(row: Partial<ProductRow> = {}): ProductRow {
  return {
    id: 1,
    name: "Lenovo Legion 5",
    brand: "Lenovo",
    type: "laptop",
    category: "Laptop",
    image: ADMIN,
    price: 1_200_000,
    stock: "In Stock",
    stock_quantity: 2,
    model_3d: null,
    specs: { detail: "16 GB" },
    full_specs: { galleryManagedBy: "admin", gallery: [{ url: ADMIN, label: "Front" }] },
    ...row,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("GOOGLE_DRIVE_PHOTO_FOLDER_ID", FOLDER);
  vi.mocked(getGoogleDriveReadToken).mockResolvedValue("test-token");
  vi.mocked(saveSheetPhotoGalleries).mockResolvedValue(1);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("model gallery identity", () => {
  it("uses the raw Model cell across the four inventory layouts and preserves specs, stock, prices and serial units", () => {
    const snapshot = parseProductionSheets({
      Laptops: [
        ["Pur no", "SN", "Model No", "Warranty", "Brand", "Model", "Specs ( Details )", "In stock status", "QTY", "Retail Price", "Wholesale & SI Price update", "Classicification"],
        ["CODE-1", "SERIAL-1", "SKU-1", "1 year", "Lenovo", " Lenovo-LEGION-5 ", "CPU / 16GB / 512GB", "P", 1, 1200, 1000, "New"],
        ["CODE-2", "SERIAL-2", "SKU-1", "1 year", "Lenovo", "LENOVO-LEGION-5", "CPU / 16GB / 512GB", "P", 1, 1200, 1000, "New"],
        ["CODE-3", "SERIAL-3", "SKU-1", "1 year", "Lenovo", "LENOVO-LEGION-5", "CPU / 32GB / 1TB", "N", 0, 1400, 1300, "Clearance"],
        ["CODE-4", "SERIAL-4", "Other model number", "1 year", "Lenovo", "", "CPU / 16GB / 1TB", "Y", 1, 1200, 1000, "New"],
      ],
      "Used Laptops": [
        ["Code", "SN", "Model No", "Warranty", "Brand", "Model", "Specs ( Details )", "Closing Stock Qty", "Retail Price (MMK)", "Grade"],
        ["CODE-5", "SERIAL-5", "SKU-2", "", "Lenovo", "lenovo-legion-5", "CPU / 8GB / 512GB", 1, 800, "A"],
      ],
      Accessories: [
        ["Pur no", "Category", "Brand", "Model No", "Model", "Specs", "Warranty", "ClosingQty", "Retail Price MMK"],
        ["A1", "Mouse", "Lenovo", "A-MODEL", "LENOVO-LEGION-5", "Optical", "", 3, 300],
        ["A2", "Mouse", "Lenovo", "A-OTHER", "Different model", "Optical", "", 4, 400],
      ],
      "PC Parts": [
        ["Pur no", "Classicification", "Brand", "Model", "Specs ( Details )", "In stock status", "QTY", "Retail Price"],
        ["P1", "GPU", "Lenovo", "LENOVO-LEGION-5", "GPU spec", "P", 1, 600],
      ],
    });
    const listings = snapshot.products.filter(item => item.photoModel === MODEL);
    expect(listings.map(item => [item.sourceSheet, item.stockQuantity, item.price]).sort()).toEqual([
      ["Accessories", 3, 300],
      ["Laptops", 0, 1400],
      ["Laptops", 2, 1200],
      ["PC Parts", 1, 600],
      ["Used Laptops", 1, 800],
    ]);
    const pool = listings.find(item => item.stockQuantity === 2)!;
    expect(pool.specs.ram).toBe("16GB");
    expect(pool.sheetUnits?.map(unit => unit.serialNumber)).toEqual(["SERIAL-1", "SERIAL-2"]);
    expect(snapshot.products.find(item => item.name === "Other model number")?.photoModel).toBeNull();
    expect(snapshot.products.find(item => item.name === "Different model")?.photoModel).toBe("different model");
  });

  it("prefers the same gallery over each listing's admin photos and restores their current admin photos after a clear", () => {
    const gallery = [
      { url: "https://shop.example/drive/cover.png", label: "Photo 1" },
      { url: "https://shop.example/drive/side.png", label: "Photo 2" },
    ];
    const secondAdmin = "https://shop.example/new-admin.png";
    const rows = [
      product(),
      product({ id: 2, image: secondAdmin, full_specs: { galleryManagedBy: "admin", gallery: [secondAdmin] } }),
      product({ id: 3, image: "https://shop.example/legacy-sheet.png", full_specs: { galleryManagedBy: "sheet" } }),
    ];
    for (const row of rows) {
      const publicListing = mapProductRow({ ...row, sheet_model_photos: { gallery } });
      expect(productPhotos(publicListing)).toEqual(gallery);
      expect(publicListing.image).toBe(gallery[0].url);
      expect(publicListing).toMatchObject({ price: row.price, stockQuantity: row.stock_quantity, specs: row.specs });
      expect(mapProductRow(row).image).toBe(row.image);
    }
    expect(rows.map(row => mapProductRow({ ...row, sheet_model_photos: { gallery: [] } }).image))
      .toEqual([ADMIN, secondAdmin, PRODUCT_PLACEHOLDER]);
    const untouched = mapProductRow({ ...rows[2], sheet_model_photos: { gallery: null } });
    expect(untouched.image).toBe(rows[2].image);
  });
});

describe("Drive gallery import", () => {
  function setupDrive() {
    const data = new Map<string, number>([["cover", 1], ["detail", 2], ["other", 3]]);
    const hosted = new Map<string, string>();
    const fileParents = new Map<string, string>();
    const folders = new Map<string, string | undefined>();
    const folderReads = vi.fn();
    const downloads = vi.fn();
    const sharedLink = `https://drive.google.com/open?id=cover&resourcekey=restricted-key`;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      const id = url.pathname.split("/").at(-1)!;
      if (folders.has(id)) {
        folderReads(id);
        const parent = folders.get(id);
        return Response.json({
          mimeType: "application/vnd.google-apps.folder",
          parents: parent ? [parent] : [],
        });
      }
      if (id === "cover" && (init.headers as Record<string, string>)["X-Goog-Drive-Resource-Keys"]) {
        expect((init.headers as Record<string, string>)["X-Goog-Drive-Resource-Keys"]).toBe("cover/restricted-key");
      }
      const version = data.get(id);
      if (!version) return new Response(null, { status: 404 });
      const bytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, version);
      if (url.searchParams.get("alt") === "media") {
        downloads(id);
        return new Response(bytes);
      }
      return Response.json({
        mimeType: "image/png",
        size: String(bytes.length),
        capabilities: { canDownload: true },
        parents: [fileParents.get(id) ?? FOLDER],
        sha256Checksum: createHash("sha256").update(bytes).digest("hex"),
      });
    }));
    vi.mocked(findProductPhotoObject).mockImplementation(async path => hosted.get(path) ?? null);
    vi.mocked(uploadProductPhotoObject).mockImplementation(async path => {
      const url = `https://shop.example/product-photos/${path}`;
      hosted.set(path, url);
      return url;
    });
    return { data, downloads, sharedLink, fileParents, folders, folderReads };
  }

  it("imports files from model subfolders and rejects images outside the dedicated folder", async () => {
    const { fileParents, folders, folderReads, downloads } = setupDrive();
    folders.set("model-folder", FOLDER);
    folders.set("unrelated-folder", undefined);
    fileParents.set("cover", "model-folder");
    fileParents.set("detail", "model-folder");
    fileParents.set("other", "unrelated-folder");
    sheet([["Model"], [MODEL, link("cover"), link("detail")], ["Other", link("other")]]);

    const result = await syncSheetPhotos([...PILOT, { photoModel: "other" }], { dryRun: false });

    expect(result.warnings).toEqual([expect.stringContaining("Photo row 4 (Other), column C")]);
    expect(folderReads.mock.calls.map(([id]) => id).sort()).toEqual(["model-folder", "unrelated-folder"]);
    expect(downloads.mock.calls.map(([id]) => id).sort()).toEqual(["cover", "detail"]);
    expect(vi.mocked(saveSheetPhotoGalleries).mock.lastCall![2]).toEqual([
      expect.objectContaining({ model_key: MODEL, gallery: [expect.any(Object), expect.any(Object)] }),
    ]);
  });

  it("publishes and displays galleries past the former limits with the cover first", async () => {
    const { data } = setupDrive();
    const ids = Array.from({ length: 14 }, (_, index) => `image-${index}`);
    ids.forEach((id, index) => data.set(id, index + 1));
    sheet([["Model"], [MODEL, "", ...ids.map(link)]]);

    expect(await syncSheetPhotos(PILOT, { dryRun: false })).toMatchObject({ warnings: [] });
    const [{ gallery }] = vi.mocked(saveSheetPhotoGalleries).mock.lastCall![2];
    expect(gallery).toHaveLength(14);
    expect(gallery.map(photo => photo.label)).toEqual(ids.map((_, index) => `Photo ${index + 1}`));
    const shown = mapProductRow(product({ sheet_model_photos: { gallery } }));
    expect(shown.image).toBe(gallery[0].url);
    expect(productPhotos(shown)).toEqual(gallery);
  });

  it("reports invalid links beyond column Z using their workbook column", async () => {
    sheet([["Model"], [MODEL, ...Array<string>(24).fill(""), "invalid link"]]);
    expect((await syncSheetPhotos(PILOT, { dryRun: true })).warnings).toEqual([
      expect.stringContaining("column AA"),
    ]);
  });

  it("keeps the first filled link as cover, reuses hosted versions, and assigns a new URL for changed content or a replacement link", async () => {
    const { data, downloads, sharedLink } = setupDrive();
    const products = [...PILOT, { photoModel: "other" }];
    sheet([["Name"], [" LENOVO-LEGION-5 ", "", sharedLink, link("detail")], ["Other", link("cover")]]);

    expect(await syncSheetPhotos(products, { dryRun: false })).toEqual({ changed: 1, warnings: [] });
    const first = vi.mocked(saveSheetPhotoGalleries).mock.lastCall![2];
    expect(first[0].gallery.map(photo => photo.label)).toEqual(["Photo 1", "Photo 2"]);
    expect(first[0].gallery[0].url).toBe(first[1].gallery[0].url);
    expect(downloads.mock.calls.map(([id]) => id).sort()).toEqual(["cover", "detail"]);

    await syncSheetPhotos(products, { dryRun: false });
    expect(downloads).toHaveBeenCalledTimes(2);
    data.set("cover", 4);
    await syncSheetPhotos(products, { dryRun: false });
    const revised = vi.mocked(saveSheetPhotoGalleries).mock.lastCall![2];
    expect(revised[0].gallery[0].url).not.toBe(first[0].gallery[0].url);
    expect(revised[0].gallery[1].url).toBe(first[0].gallery[1].url);

    sheet([["Model"], ["Lenovo-Legion-5", link("other"), link("detail")]]);
    await syncSheetPhotos(products, { dryRun: false });
    expect(vi.mocked(saveSheetPhotoGalleries).mock.lastCall![2][0].gallery[0].url)
      .not.toBe(revised[0].gallery[0].url);
    expect(downloads).toHaveBeenCalledTimes(4);
  });

  it("retains models with access failures, duplicates and invalid links while publishing a valid model", async () => {
    setupDrive();
    sheet([
      ["Model"],
      ["LENOVO-LEGION-5", link("cover"), link("inaccessible")],
      [" Other ", link("other")],
      ["duplicate", link("detail")],
      ["DuPliCATe", link("detail")],
      ["invalid", "https://example.org/photo.jpg"],
      ["unmatched", link("cover")],
    ]);
    const products = [...PILOT, ...["other", "duplicate", "invalid"].map(photoModel => ({ photoModel }))];
    const report = await syncSheetPhotos(products, { dryRun: false });
    expect(report.warnings.join("\n")).toMatch(/row 3 .*column D.*HTTP 404/);
    expect(report.warnings.join("\n")).toMatch(/rows 5, 6 duplicate model/);
    expect(report.warnings.join("\n")).toMatch(/row 7 .*column C needs a Google Drive file link/);
    expect(report.warnings.join("\n")).toContain('have no inventory Model match for "unmatched"');
    expect(saveSheetPhotoGalleries).toHaveBeenCalledWith(EVENT_TIME,
      [MODEL, "other", "duplicate", "invalid", "unmatched"], [expect.objectContaining({ model_key: "other" })]);
  });

  it("distinguishes cleared links and a deleted row from an unreadable or malformed tab", async () => {
    sheet([["Model"], ["LENOVO-LEGION-5", "", "", "", ""]]);
    await syncSheetPhotos(PILOT, { dryRun: false });
    expect(saveSheetPhotoGalleries).toHaveBeenLastCalledWith(EVENT_TIME, [MODEL], [{ model_key: MODEL, gallery: [] }]);
    sheet([["Model"]]);
    await syncSheetPhotos(PILOT, { dryRun: false });
    expect(saveSheetPhotoGalleries).toHaveBeenLastCalledWith(EVENT_TIME, [], []);

    vi.mocked(fetchPhotoSheet).mockRejectedValueOnce(new Error("Google Sheets returned HTTP 403."));
    expect((await syncSheetPhotos(PILOT, { dryRun: false })).warnings[0]).toContain("HTTP 403");
    sheet([["Wrong header"], ["LENOVO-LEGION-5", link("cover")]]);
    expect((await syncSheetPhotos(PILOT, { dryRun: false })).warnings[0]).toContain("Expected Model or Name");
    sheet([["Name"], ["", link("cover")]]);
    expect((await syncSheetPhotos(PILOT, { dryRun: false })).warnings[0]).toContain("Photo row 3 needs a model");
    expect(saveSheetPhotoGalleries).toHaveBeenCalledTimes(2);
  });

  it("checks Drive metadata on a dry run without downloading or writing", async () => {
    const { downloads } = setupDrive();
    sheet([["Model"], [MODEL, link("cover")]]);
    expect(await syncSheetPhotos(PILOT, { dryRun: true })).toEqual({ changed: 0, warnings: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(downloads).not.toHaveBeenCalled();
    expect(findProductPhotoObject).not.toHaveBeenCalled();
    expect(uploadProductPhotoObject).not.toHaveBeenCalled();
    expect(saveSheetPhotoGalleries).not.toHaveBeenCalled();
  });
});
