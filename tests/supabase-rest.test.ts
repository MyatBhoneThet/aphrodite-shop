import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// supabase.ts reads its connection settings once, at import time.
vi.hoisted(() => {
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
});

import { hasSheetPhotoSchema, insertAuditLog, selectOrderAuditEvents, selectProducts, upsertProductionProducts } from "../app/lib/supabase";

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const AUDIT_ENTRY = {
  actor_id: "admin-1",
  action: "order.status.update",
  target_type: "order",
  target_id: "order-1",
};

describe("Supabase REST responses", () => {
  it("keeps storefront reads available if the photo relationship has not been migrated", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        code: "PGRST200",
        message: "Could not find a relationship between 'products' and 'sheet_model_photos' in the schema cache",
      }, { status: 400 }))
      .mockResolvedValueOnce(Response.json([{ id: 1, image: "/old-cover.jpg" }]));
    vi.stubGlobal("fetch", request);

    await expect(selectProducts({ type: "laptop", limit: 3 })).resolves.toEqual([{ id: 1, image: "/old-cover.jpg" }]);
    const first = new URL(String(request.mock.calls[0][0])).searchParams;
    const second = new URL(String(request.mock.calls[1][0])).searchParams;
    expect(first.get("select")).toContain("sheet_model_photos(gallery)");
    expect(second.get("select")).not.toContain("sheet_model_photos");
    expect(second.get("type")).toBe("eq.laptop");
    expect(second.get("limit")).toBe("3");
  });

  it("detects an unmigrated database and can write inventory without the photo column", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        code: "42703",
        message: "column products.sheet_photo_model does not exist",
      }, { status: 400 }))
      .mockImplementation(async () => Response.json([]));
    vi.stubGlobal("fetch", request);

    const photoSchemaReady = await hasSheetPhotoSchema();
    expect(photoSchemaReady).toBe(false);
    await upsertProductionProducts([{
      sourceKey: "production:accessories:1",
      sourceSheet: "Accessories",
      photoModel: "model one",
      stockQuantity: 2,
      price: 400,
    }], { includeSheetPhotoModel: photoSchemaReady });

    const write = request.mock.calls.find(([, init]) => init?.method === "POST");
    const [row] = JSON.parse(String(write?.[1]?.body));
    expect(row).toMatchObject({ stock_quantity: 2, price: 400 });
    expect(row).not.toHaveProperty("sheet_photo_model");
  });

  // PostgREST answers an insert sent with "Prefer: return=minimal" with 201 and
  // an EMPTY body. Treating that as JSON threw after the row was written, so
  // successful admin actions came back as 500 errors.
  it("accepts the empty 201 that a return=minimal insert returns", async () => {
    const fetchMock = stubFetch(new Response(null, { status: 201 }));

    await expect(insertAuditLog(AUDIT_ENTRY)).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://project.supabase.co/rest/v1/audit_log");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Prefer")).toBe("return=minimal");
  });

  it("still parses a JSON body", async () => {
    const rows = [
      { action: "sheet_stock_deducted", new_data: {}, created_at: "2026-09-15T00:00:00Z" },
    ];
    stubFetch(
      new Response(JSON.stringify(rows), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    await expect(
      selectOrderAuditEvents("order-1", ["sheet_stock_deducted"])
    ).resolves.toEqual(rows);
  });

  it("still reports a failed request", async () => {
    stubFetch(
      new Response(JSON.stringify({ message: "permission denied for table audit_log" }), {
        status: 403,
      })
    );

    await expect(insertAuditLog(AUDIT_ENTRY)).rejects.toThrow(
      "permission denied for table audit_log"
    );
  });
});
