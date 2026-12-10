import { badRequest, forbidden, payloadTooLarge, unsupportedMediaType } from "./errors";

export const MAX_JSON_BODY_BYTES = 64 * 1024;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function assertSameOriginWrite(request: Request) {
  if (SAFE_METHODS.has(request.method)) return;

  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site" || (origin === null && fetchSite === "same-site")) {
    throw forbidden("Cross-origin request denied.");
  }

  // Server-to-server clients may send no browser origin or fetch metadata.
  if (origin === null) return;
  const appUrl = process.env.APP_URL;
  const configuredOrigin = appUrl ? URL.parse(appUrl)?.origin : undefined;
  if (origin !== new URL(request.url).origin && origin !== configuredOrigin) {
    throw forbidden("Cross-origin request denied.");
  }
}

function mediaType(request: Request) {
  return request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
}

export function isMultipartForm(request: Request) {
  return mediaType(request) === "multipart/form-data";
}

/** Enforce the declared size and count streamed bytes when it is missing or wrong. */
async function readBoundedBody(request: Request, limit: number, missingBody: string) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > limit) throw payloadTooLarge();
  if (!request.body) throw badRequest(missingBody);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    totalBytes += value.byteLength;
    if (totalBytes > limit) {
      void reader.cancel().catch(() => {});
      throw payloadTooLarge();
    }
    chunks.push(value);
  }

  if (totalBytes === 0) throw badRequest(missingBody);

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function readJsonBody(request: Request): Promise<unknown> {
  assertSameOriginWrite(request);
  const type = mediaType(request);
  if (type !== "application/json" && !type?.endsWith("+json")) throw unsupportedMediaType();
  const body = await readBoundedBody(request, MAX_JSON_BODY_BYTES, "A JSON request body is required.");

  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw badRequest("The request body must contain valid JSON.");
  }
}

export async function readMultipartForm(request: Request, maxFileBytes: number): Promise<FormData> {
  assertSameOriginWrite(request);
  if (!isMultipartForm(request)) throw unsupportedMediaType("Content-Type must be multipart/form-data.");
  // Leave space for metadata fields, part headers and boundaries.
  const bytes = await readBoundedBody(request, maxFileBytes + MAX_JSON_BODY_BYTES, "An upload is required.");
  try {
    return await new Response(bytes, {
      headers: { "Content-Type": request.headers.get("content-type")! },
    }).formData();
  } catch {
    throw badRequest("The upload could not be read. Choose the file again and retry.");
  }
}
