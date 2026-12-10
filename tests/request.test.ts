import { describe, expect, it } from "vitest";
import { MAX_JSON_BODY_BYTES, readJsonBody, readMultipartForm } from "../app/lib/request";

function jsonRequest(body: string, contentType = "application/json") {
  return new Request("http://localhost/api/test", {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  });
}

describe("bounded JSON request parsing", () => {
  it("accepts a valid JSON body", async () => {
    await expect(readJsonBody(jsonRequest('{"ok":true}'))).resolves.toEqual({
      ok: true,
    });
  });

  it("rejects malformed JSON", async () => {
    await expect(readJsonBody(jsonRequest("{"))).rejects.toMatchObject({
      status: 400,
    });
  });

  it("rejects unsupported content types", async () => {
    await expect(
      readJsonBody(jsonRequest("ok=true", "application/x-www-form-urlencoded"))
    ).rejects.toMatchObject({ status: 415 });
  });

  it("rejects bodies beyond the configured limit", async () => {
    const body = JSON.stringify({ value: "x".repeat(MAX_JSON_BODY_BYTES) });

    await expect(readJsonBody(jsonRequest(body))).rejects.toMatchObject({
      status: 413,
    });
  });
});

describe("browser write protection", () => {
  it.each<HeadersInit>([
    { origin: "https://another.test" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
  ])("blocks an off-origin write with %j", async (headers) => {
    const request = new Request("https://shop.test/api/test", {
      method: "POST",
      headers: new Headers(headers),
      body: "{}",
    });
    request.headers.set("Content-Type", "application/json");
    await expect(readJsonBody(request)).rejects.toMatchObject({ status: 403 });
  });

  it("accepts a same-origin write", async () => {
    const request = new Request("https://shop.test/api/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "https://shop.test" },
      body: "{}",
    });
    await expect(readJsonBody(request)).resolves.toEqual({});
  });
});

describe("bounded multipart parsing", () => {
  it("preserves upload files and metadata", async () => {
    const form = new FormData();
    form.set("file", new File(["abc"], "example.jpg", { type: "image/jpeg" }));
    form.set("message", "hello");

    const parsed = await readMultipartForm(new Request("https://shop.test/api/test", {
      method: "POST",
      body: form,
    }), 1024);

    expect(parsed.get("message")).toBe("hello");
    const file = parsed.get("file");
    expect(file).toBeInstanceOf(File);
    expect(file).toMatchObject({ name: "example.jpg", size: 3, type: "image/jpeg" });
  });

  it("rejects an oversized upload without a Content-Length header", async () => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(MAX_JSON_BODY_BYTES + 1024)]), "mock.jpg");
    const request = new Request("https://shop.test/api/test", {
      method: "POST",
      body: form,
    });
    expect(request.headers.has("content-length")).toBe(false);
    await expect(readMultipartForm(request, 1024)).rejects.toMatchObject({ status: 413 });
  });

  it("rejects a malformed upload", async () => {
    const request = new Request("https://shop.test/api/test", {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data; boundary=example" },
      body: "invalid",
    });
    await expect(readMultipartForm(request, 1024)).rejects.toMatchObject({ status: 400 });
  });
});
