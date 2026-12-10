import { createHash, generateKeyPairSync } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("matches photos within each inventory tab and imports Drive photos only for visible products", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
  vi.stubEnv("GOOGLE_SHEETS_CLIENT_EMAIL", "sync@example.test");
  vi.stubEnv("GOOGLE_SHEETS_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("GOOGLE_SHEETS_SPREADSHEET_ID", "inventory");
  vi.stubEnv("GOOGLE_SHEETS_IMAGE_SPREADSHEET_ID", "images");
  vi.stubEnv("GOOGLE_DRIVE_PHOTO_FOLDER_ID", "photo-folder");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://store.example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-public");

  const bytes = Uint8Array.from(Buffer.from("89504e470d0a1a0a", "hex"));
  const front = "https://drive.google.com/file/d/front-file/view";
  const back = "https://cdn.example.test/back.png";
  const partPhoto = "https://cdn.example.test/part.webp";
  const accessoryNamePhoto = "https://cdn.example.test/accessory-by-name.webp";
  const componentNamePhoto = "https://cdn.example.test/component-by-name.webp";
  let partsTabAvailable = true;
  const mockFetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(request));
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "test-token" });
    if (url.pathname.endsWith("/inventory")) {
      return Response.json({ sheets: ["New & Clearance Laptops", "Accessories", "PC Components"]
        .map((title, sheetId) => ({ properties: { title, sheetId } })) });
    }
    if (url.pathname.endsWith("/inventory/values:batchGet")) {
      return Response.json({ valueRanges: [{ range: "'New & Clearance Laptops'!A:Z", values: [
        ["Remark", "Code", "SN", "Model No.", "Warranty", "Grade", "Brand", "Model", "Specs ( Details )", "In-Stock Status", "QTY", "Retail Price", "Wholesale & SI Price update"],
        ["", "C1", "", "SKU-UP", "1 Year", "Brand New", "Lenovo", "Upcoming laptop", "16GB", "UP", 1, 2000],
        ["", "C2", "", "SKU-P", "1 Year", "Brand New", "Lenovo", "Hidden laptop", "16GB", "P", 1, 2000],
      ] }, { range: "'Accessories'!A:Z", values: [
        ["Pur no", "Category", "Brand", "Model No.", "Model", "Specs", "Warranty", "In-Stock Status", "Qty", "SN", "Retail Price MMK"],
        ["A1", "Mouse", "Test", "SKU-UP", "Mouse", "Wireless", "1 Year", "UP", 1, "", 100],
        ["A2", "Mouse", "Acme", "", "USB Mouse", "Wireless", "1 Year", "Y", 1, "SN-A2", 100],
        ["A3", "Mouse", "Other", "", "USB Mouse", "Wireless", "1 Year", "Y", 1, "SN-A3", 100],
      ] }, { range: "'PC Components'!A:Z", values: [
        ["Pur no", "Category", "Brand", "Model No.", "Description", "ClosingQty", "Retail Price MMK"],
        ["P1", "GPU", "Test", "SKU-UP", "Graphics card", 1, 500],
        ["P2", "GPU", "Acme", "", "USB Mouse", 1, 500],
      ] }] });
    }
    if (url.pathname.includes("/images/values/")) {
      const range = decodeURIComponent(url.pathname);
      if (range.includes("'Accessories'")) {
        return Response.json({ values: [
          ["Model No", "Brand", "Photo Link 1", "Product Name"],
          ["SKU-UP", "", front],
          ["", " ACME ", accessoryNamePhoto, "usb   mouse"],
        ] });
      }
      if (range.includes("'PC Components'")) {
        return partsTabAvailable
          ? Response.json({ values: [
              ["Model No", "Front", "Brand", "Product Name"],
              ["SKU-UP", partPhoto],
              ["", componentNamePhoto, "Acme", "USB Mouse"],
            ] })
          : new Response(null, { status: 403 });
      }
      return Response.json({ values: [
        ["Model No", "Front", "Back"],
        [" sku-up ", front, back],
        ["SKU-P", "https://drive.google.com/file/d/hidden-file/view"],
      ] });
    }
    if (url.hostname === "www.googleapis.com" && url.pathname.endsWith("/front-file")) {
      if (url.searchParams.get("alt") === "media") return new Response(bytes);
      return Response.json({ mimeType: "image/png", size: String(bytes.length), parents: ["photo-folder"],
        sha256Checksum: createHash("sha256").update(bytes).digest("hex"), capabilities: { canDownload: true } });
    }
    if (url.hostname === "store.example.test" && init?.method === "HEAD") return new Response(null, { status: 404 });
    if (url.hostname === "store.example.test" && init?.method === "POST") return Response.json({});
    throw new Error("Unexpected request " + url.origin + url.pathname);
  });
  vi.stubGlobal("fetch", mockFetch);
  vi.resetModules();
  const { fetchProductsSheet } = await import("../app/lib/google-sheets");

  const { products } = await fetchProductsSheet(undefined, { includeImages: true });
  const bySheet = (sheet: string) => products.find(product => product.sourceSheet === sheet && product.fullSpecs.modelNumber === "SKU-UP");

  expect(bySheet("Laptops")).toMatchObject({
    stockQuantity: 0,
    fullSpecs: { comingSoon: true, imageSheetGallery: [
      { label: "Front view", url: expect.stringContaining("/product-photos/drive/") },
      { label: "Rear view", url: back },
    ] },
  });
  expect(bySheet("Accessories")).toMatchObject({
    stockQuantity: 0, fullSpecs: { comingSoon: true, imageSheetGallery: [
      { label: "Photo 1", url: expect.stringContaining("/product-photos/drive/") },
    ] },
  });
  expect(bySheet("PC Parts")).toMatchObject({
    stockQuantity: 1, fullSpecs: { imageSheetGallery: [{ label: "Front view", url: partPhoto }] },
  });
  const byName = (sheet: string, brand: string) => products.find(product => product.sourceSheet === sheet &&
    product.name === "USB Mouse" && product.brand === brand);
  expect(byName("Accessories", "Acme")?.fullSpecs.imageSheetGallery).toEqual([
    { label: "Photo 1", url: accessoryNamePhoto },
  ]);
  expect(byName("Accessories", "Other")?.fullSpecs.imageSheetGallery).toEqual([]);
  expect(byName("PC Parts", "Acme")?.fullSpecs.imageSheetGallery).toEqual([
    { label: "Front view", url: componentNamePhoto },
  ]);
  expect(products.find(product => product.fullSpecs.modelNumber === "SKU-P")?.fullSpecs.imageSheetGallery).toBeUndefined();
  expect(mockFetch.mock.calls.filter(([request]) => String(request).includes("/front-file?"))).toHaveLength(2);

  partsTabAvailable = false;
  const partial = await fetchProductsSheet(undefined, { includeImages: true, dryRun: true });
  expect(partial.warnings.join(" ")).toContain("Image Sheet PC Components could not be read");
  expect(partial.products.find(product => product.sourceSheet === "PC Parts")?.fullSpecs.imageSheetGallery).toBeUndefined();
  expect(mockFetch.mock.calls.some(([request]) => String(request).includes("hidden-file"))).toBe(false);
});
