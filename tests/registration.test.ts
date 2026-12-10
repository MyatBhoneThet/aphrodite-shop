import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("public registration", () => {
  it("uses anonymous signup, does not force confirmation, and requests no role", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example.com");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-test-key");

    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("")).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user: { id: "user-1", email: "new@example.com" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const { registerUser } = await import("../app/lib/supabase");
    const result = await registerUser({
      email: "new@example.com",
      password: "long-enough-password",
      fullName: "New User",
    });

    expect(result.requiresEmailVerification).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const checkUrl = new URL(fetchMock.mock.calls[0][0]);
    expect(checkUrl.origin).toBe("https://api.pwnedpasswords.com");
    expect(checkUrl.pathname).toMatch(/^\/range\/[A-F0-9]{5}$/);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("Add-Padding")).toBe("true");

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
    const headers = new Headers(init.headers);

    expect(url).toBe("https://project.example.com/auth/v1/signup");
    expect(headers.get("apikey")).toBe("anon-test-key");
    expect(headers.get("Authorization")).toBe("Bearer anon-test-key");
    expect(payload).toEqual({
      email: "new@example.com",
      password: "long-enough-password",
      data: { full_name: "New User" },
    });
    expect(payload).not.toHaveProperty("email_confirm");
    expect(JSON.stringify(payload)).not.toContain("role");
  });

  it("rejects a breached password before contacting Supabase", async () => {
    const password = "long-enough-password";
    const suffix = createHash("sha1").update(password).digest("hex").toUpperCase().slice(5);
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(suffix + ":12"));
    vi.stubGlobal("fetch", fetchMock);

    const { registerUser } = await import("../app/lib/supabase");
    await expect(registerUser({ email: "new@example.com", password })).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
