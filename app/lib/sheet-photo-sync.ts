import { createHash } from "node:crypto";
import { columnLetter, fetchPhotoSheet, getGoogleDriveReadToken } from "./google-sheets";
import {
  MAX_PRODUCT_PHOTO_BYTES,
  normalizeSheetPhotoModel,
  PRODUCT_PHOTO_TYPES,
  type ProductPhoto,
} from "./product-gallery";
import { findProductPhotoObject, saveSheetPhotoGalleries, uploadProductPhotoObject } from "./supabase";

type DriveLink = { id: string; resourceKey: string | null };
type PhotoCell = { column: string; link: DriveLink };
type PhotoRow = { model: string; label: string; row: number; cells: PhotoCell[]; invalid: boolean };

const DRIVE_ID = /^[a-zA-Z0-9_-]+$/;
const DRIVE_TIMEOUT_MS = 10_000;
const CONCURRENT_FILES = 8;

function parseDriveLink(value: unknown): DriveLink | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (url.origin !== "https://drive.google.com" || url.username || url.password) return null;
    const filePath = url.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)(?:\/view|\/preview|\/edit)?\/?$/);
    const id = filePath?.[1] ?? (["/open", "/uc"].includes(url.pathname) ? url.searchParams.get("id") : null);
    const resourceKey = url.searchParams.get("resourcekey");
    return id && DRIVE_ID.test(id) && (resourceKey === null || DRIVE_ID.test(resourceKey))
      ? { id, resourceKey }
      : null;
  } catch {
    return null;
  }
}

function hasValue(value: unknown) {
  return typeof value === "string" ? value.trim() !== "" : value != null;
}

function parsePhotoRows(values: unknown) {
  if (!Array.isArray(values) || !values.every(row => Array.isArray(row)) ||
      !["model", "name"].includes(normalizeSheetPhotoModel(values[0]?.[0]) ?? "")) {
    throw new Error("Expected Model or Name in B2 and photo links starting in column C.");
  }

  const rowsByModel = new Map<string, PhotoRow[]>();
  const warnings: string[] = [];

  for (const [index, valuesRow] of values.slice(1).entries()) {
    const [name, ...links] = valuesRow;
    const model = normalizeSheetPhotoModel(name);
    const row = index + 3;
    if (!model) {
      if (hasValue(name) || links.some(hasValue)) throw new Error(`Photo row ${row} needs a model name in column B.`);
      continue;
    }

    const label = String(name).trim();
    const entry: PhotoRow = { model, label, row, cells: [], invalid: false };
    for (const [offset, value] of links.entries()) {
      if (!hasValue(value)) continue;
      const column = columnLetter(offset + 2);
      const link = parseDriveLink(value);
      if (link) {
        entry.cells.push({ column, link });
      } else {
        entry.invalid = true;
        warnings.push(`Photo row ${row} (${label}), column ${column} needs a Google Drive file link.`);
      }
    }
    const entries = rowsByModel.get(model) ?? [];
    entries.push(entry);
    rowsByModel.set(model, entries);
  }

  return { rowsByModel, warnings };
}

function getDriveFile({ id, resourceKey }: DriveLink, token: string, query: Record<string, string>) {
  const params = new URLSearchParams({ supportsAllDrives: "true", ...query });
  return fetch(`https://www.googleapis.com/drive/v3/files/${id}?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(resourceKey ? { "X-Goog-Drive-Resource-Keys": `${id}/${resourceKey}` } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(DRIVE_TIMEOUT_MS),
  });
}

async function isInPhotoFolder(
  parent: string | undefined,
  root: string,
  token: string,
  folderParents: Map<string, Promise<string | undefined>>
) {
  const visited = new Set<string>();
  while (parent && DRIVE_ID.test(parent) && !visited.has(parent)) {
    if (parent === root) return true;
    visited.add(parent);
    let next = folderParents.get(parent);
    if (!next) {
      next = getDriveFile({ id: parent, resourceKey: null }, token, {
        fields: "mimeType,parents,trashed",
      }).then(async response => {
        if (!response.ok) throw new Error(`Drive could not read an enclosing folder (HTTP ${response.status}).`);
        const folder = await response.json() as { mimeType?: string; parents?: string[]; trashed?: boolean };
        return folder.mimeType === "application/vnd.google-apps.folder" && !folder.trashed
          ? folder.parents?.[0]
          : undefined;
      });
      folderParents.set(parent, next);
    }
    parent = await next;
  }
  return false;
}

async function readImage(response: Response, size: number) {
  if (!response.ok || !response.body) throw new Error(`Drive download returned HTTP ${response.status}.`);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel().catch(() => {});
      throw new Error("The file changed size during import. Try syncing again.");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) throw new Error("The file changed size during import. Try syncing again.");
  return bytes.buffer;
}

function matchesImageType(buffer: ArrayBuffer, mimeType: string) {
  const bytes = Buffer.from(buffer);
  if (mimeType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  if (mimeType === "image/jpeg") return bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
  return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
}

async function loadDrivePhoto(
  link: DriveLink,
  token: string,
  folderId: string,
  dryRun: boolean,
  uploads: Map<string, Promise<string>>,
  folderParents: Map<string, Promise<string | undefined>>
) {
  const response = await getDriveFile(link, token, {
    fields: "mimeType,size,trashed,parents,sha256Checksum,md5Checksum,capabilities(canDownload)",
  });
  if (!response.ok) throw new Error(`Drive could not read the file (HTTP ${response.status}). Check that the file exists and is shared with the sync account.`);
  const file = await response.json() as {
    mimeType?: string;
    size?: string;
    trashed?: boolean;
    parents?: string[];
    sha256Checksum?: string;
    md5Checksum?: string;
    capabilities?: { canDownload?: boolean };
  };
  if (file.trashed || !file.capabilities?.canDownload) throw new Error("Drive does not allow the sync account to download this file.");
  if (!(await isInPhotoFolder(file.parents?.[0], folderId, token, folderParents))) {
    throw new Error("Move the image into the configured Drive photo folder or one of its subfolders.");
  }
  const mimeType = file.mimeType;
  if (!mimeType || !PRODUCT_PHOTO_TYPES.has(mimeType)) throw new Error("Use a JPG, PNG or WebP image.");
  const size = Number(file.size);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_PRODUCT_PHOTO_BYTES) {
    throw new Error("Use a nonempty image no larger than 5 MB.");
  }
  const algorithm = file.sha256Checksum ? "sha256" : "md5";
  const checksum = (file.sha256Checksum || file.md5Checksum)?.toLowerCase();
  if (!checksum || !/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(checksum)) {
    throw new Error("Drive did not provide a checksum for this image.");
  }
  if (dryRun) return null;

  const version = createHash("sha256").update(`${link.id}:${mimeType}:${checksum}`).digest("hex");
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
  const path = `drive/${version}.${extension}`;
  let upload = uploads.get(path);
  if (!upload) {
    upload = (async () => {
      const existing = await findProductPhotoObject(path);
      if (existing) return existing;

      const media = await getDriveFile(link, token, { alt: "media" });
      const bytes = await readImage(media, size);
      if (createHash(algorithm).update(Buffer.from(bytes)).digest("hex") !== checksum) {
        throw new Error("The file changed during import. Try syncing again.");
      }
      if (!matchesImageType(bytes, mimeType)) throw new Error("The downloaded file does not match its image type.");
      return uploadProductPhotoObject(path, bytes, mimeType, true);
    })();
    uploads.set(path, upload);
  }
  return upload;
}

type FileResult = { url: string | null } | { error: string };

function linkKey(link: DriveLink) {
  return `${link.id}:${link.resourceKey ?? ""}`;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error.";
}

/** Photo work is independent of inventory writes. Each check revalidates Drive
 * access and checks content versions, including when all sheet cells stayed the same. */
export async function syncSheetPhotos(
  products: { photoModel: string | null }[],
  { dryRun }: { dryRun: boolean }
) {
  let observedAt: string;
  let parsed: ReturnType<typeof parsePhotoRows>;
  try {
    const photoSheet = await fetchPhotoSheet();
    observedAt = photoSheet.observedAt;
    parsed = parsePhotoRows(photoSheet.values);
  } catch (error) {
    return { changed: 0, warnings: [`Photo tab could not be read. ${message(error)} Existing galleries were kept.`] };
  }

  const { rowsByModel, warnings } = parsed;
  const modelKeys = new Set(products.map(product => product.photoModel));
  const usableRows: PhotoRow[] = [];
  for (const [model, entries] of rowsByModel) {
    const [entry] = entries;
    const rowNumbers = entries.map(item => item.row).join(", ");
    if (entries.length > 1) warnings.push(`Photo rows ${rowNumbers} duplicate model "${entry.label}". Keep one row per model.`);
    if (!modelKeys.has(model)) warnings.push(`Photo row(s) ${rowNumbers} have no inventory Model match for "${entry.label}".`);
    else if (entries.length === 1 && !entry.invalid) usableRows.push(entry);
  }

  const links = new Map(usableRows.flatMap(row => row.cells.map(({ link }) => [linkKey(link), link] as const)));
  const results = new Map<string, FileResult>();
  if (links.size) {
    const folderId = process.env.GOOGLE_DRIVE_PHOTO_FOLDER_ID?.trim();
    try {
      if (!folderId || !DRIVE_ID.test(folderId)) throw new Error("Set GOOGLE_DRIVE_PHOTO_FOLDER_ID to the shared photo folder ID.");
      const token = await getGoogleDriveReadToken();
      const uploads = new Map<string, Promise<string>>();
      const folderParents = new Map<string, Promise<string | undefined>>();
      const files = [...links];
      for (let start = 0; start < files.length; start += CONCURRENT_FILES) {
        await Promise.all(files.slice(start, start + CONCURRENT_FILES).map(async ([key, link]) => {
          try {
            results.set(key, { url: await loadDrivePhoto(link, token, folderId, dryRun, uploads, folderParents) });
          } catch (error) {
            results.set(key, { error: message(error) });
          }
        }));
      }
    } catch (error) {
      for (const key of links.keys()) results.set(key, { error: message(error) });
    }
  }

  const galleries: { model_key: string; gallery: ProductPhoto[] }[] = [];
  for (const row of usableRows) {
    const gallery: ProductPhoto[] = [];
    let failed = false;
    for (const { link, column } of row.cells) {
      const result = results.get(linkKey(link))!;
      if ("error" in result) {
        warnings.push(`Photo row ${row.row} (${row.label}), column ${column} could not be imported. ${result.error}`);
        failed = true;
      } else if (result.url && !gallery.some(photo => photo.url === result.url)) {
        gallery.push({ url: result.url, label: `Photo ${gallery.length + 1}` });
      }
    }
    if (!failed) galleries.push({ model_key: row.model, gallery });
  }

  let changed = 0;
  if (!dryRun) {
    try {
      changed = await saveSheetPhotoGalleries(observedAt, [...rowsByModel.keys()], galleries);
    } catch (error) {
      warnings.push(`Photo galleries could not be saved. ${message(error)} Existing galleries were kept.`);
    }
  }
  return { changed, warnings };
}
