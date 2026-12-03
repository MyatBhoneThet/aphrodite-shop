import { createHash } from "node:crypto";
import { MAX_PRODUCT_PHOTO_BYTES, PRODUCT_PHOTO_TYPES } from "./product-gallery";
import { findProductPhotoObject, uploadProductPhotoObject } from "./supabase";

type DriveLink = { id: string; resourceKey: string | null };

const DRIVE_ID = /^[a-zA-Z0-9_-]+$/;
const DRIVE_TIMEOUT_MS = 10_000;
const CONCURRENT_FILES = 8;

export function parseDrivePhotoLink(value: unknown): DriveLink | null {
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

function getDriveFile({ id, resourceKey }: DriveLink, token: string, query: Record<string, string>) {
  const params = new URLSearchParams({ supportsAllDrives: "true", ...query });
  return fetch(`https://www.googleapis.com/drive/v3/files/${id}?${params}`, {
    redirect: "error",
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
  if (!checksum || !/^[a-f0-9]+$/.test(checksum) || checksum.length !== (algorithm === "sha256" ? 64 : 32)) {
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
      return uploadProductPhotoObject(path, bytes, mimeType, { upsert: true });
    })();
    uploads.set(path, upload);
  }
  return upload;
}


type DriveResult = { url: string | null; error?: never } | { error: string; url?: never };

export async function loadLaptopDrivePhotos(
  links: DriveLink[],
  getToken: () => Promise<string>,
  dryRun: boolean
): Promise<Map<string, DriveResult>> {
  const uniqueLinks = new Map(links.map(link => [drivePhotoKey(link), link]));
  const results = new Map<string, DriveResult>();
  if (!uniqueLinks.size) return results;

  let token: string;
  const folderId = process.env.GOOGLE_DRIVE_PHOTO_FOLDER_ID?.trim();
  try {
    if (!folderId || !DRIVE_ID.test(folderId)) {
      throw new Error("Set GOOGLE_DRIVE_PHOTO_FOLDER_ID to the shared photo folder ID.");
    }
    token = await getToken();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not authorize Drive.";
    return new Map([...uniqueLinks.keys()].map(key => [key, { error: message }]));
  }

  const uploads = new Map<string, Promise<string>>();
  const folderParents = new Map<string, Promise<string | undefined>>();
  const queue = [...uniqueLinks];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENT_FILES, queue.length) }, async () => {
    while (next < queue.length) {
      const [key, link] = queue[next++];
      try {
        const url = await loadDrivePhoto(link, token, folderId, dryRun, uploads, folderParents);
        results.set(key, { url });
      } catch (error) {
        results.set(key, { error: error instanceof Error ? error.message : "Could not import Drive photo." });
      }
    }
  }));
  return results;
}

export function drivePhotoKey(link: DriveLink) {
  return `${link.id}:${link.resourceKey ?? ""}`;
}
