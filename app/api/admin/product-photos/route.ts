import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { authenticate } from "@/app/lib/backend";
import { badRequest, handleRouteError } from "@/app/lib/errors";
import { MAX_PRODUCT_PHOTO_BYTES, PRODUCT_PHOTO_TYPES } from "@/app/lib/product-gallery";
import { readMultipartForm } from "@/app/lib/request";
import { requireBackoffice, uploadProductPhotoObject } from "@/app/lib/supabase";

export const runtime = "nodejs";

// The product-photos bucket itself only accepts these types and rejects
// anything over 5 MB, so reject early with a message the admin can act on.
const MAX_PRODUCT_PHOTO_FILES = 12;

export async function POST(request: NextRequest) {
  try {
    const user = await authenticate(request);
    requireBackoffice(user, "products");

    const form = await readMultipartForm(request, MAX_PRODUCT_PHOTO_FILES * MAX_PRODUCT_PHOTO_BYTES);
    const files = form
      .getAll("file")
      .filter((entry): entry is File => entry instanceof File);

    if (!files.length) throw badRequest("Choose at least one photo.");
    if (files.length > MAX_PRODUCT_PHOTO_FILES) throw badRequest("Upload up to 12 photos at a time.");

    for (const file of files) {
      const name = file.name || "That file";

      if (!PRODUCT_PHOTO_TYPES.has(file.type)) {
        throw badRequest(`${name} is not a JPG, PNG or WebP image.`);
      }

      if (file.size <= 0 || file.size > MAX_PRODUCT_PHOTO_BYTES) {
        throw badRequest(`${name} must be 5 MB or smaller.`);
      }

    }

    const photos: { url: string; label: string }[] = [];
    for (const file of files) {
      const safeName =
        file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-100) || "photo";

      const url = await uploadProductPhotoObject(
        `uploads/${randomUUID()}-${safeName}`,
        await file.arrayBuffer(),
        file.type
      );

      photos.push({ url, label: "Product view" });
    }

    return NextResponse.json({ photos }, { status: 201 });
  } catch (error) {
    return handleRouteError("admin.product-photos.upload", error);
  }
}
