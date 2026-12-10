import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("password login responses", () => {
  it.each([
    [400, 401, "Invalid email or password."],
    [429, 429, "Too many authentication attempts. Please try again later."],
  ])("maps a provider response of %i to %i", async (providerStatus, status, message) => {
    vi.stubEnv("SUPABASE_URL", "https://auth.example.test");
    vi.stubEnv("SUPABASE_ANON_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Provider-only details", { status: providerStatus })));

    const customer = await import("../app/api/auth/login/route");
    const admin = await import("../app/api/admin/login/route");
    for (const [path, handler] of [["/api/auth/login", customer.POST], ["/api/admin/login", admin.POST]] as const) {
      const request = new NextRequest(new URL(path, "https://shop.example.test"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "customer@example.test", password: "example-password" }),
      });

      const response = await handler(request);
      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({ error: message });
    }
  });
});
