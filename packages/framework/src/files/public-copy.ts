import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { HttpError } from "../http/errors.ts";
import { filePath, filesDir, isFileId, withPhotoSlot } from "./storage.ts";

/**
 * Public copies of approved private photos. The original stays private: a copy has its own random id, is
 * decoded and written again as WebP (no camera, place or name data) and lies in its own folder.
 * The app decides on EVERY request whether the copy may be shown; an id alone gives no right.
 */
const copyPath = (id: string) => {
  if (!isFileId(id)) throw new HttpError(404, "not-found", "File not found.");
  return join(filesDir(), "public-copies", `${id}.webp`);
};

/** Make a public copy of the stored private photo `fileUuid`. Check the record and its approval before calling. */
export async function createPublicPhotoCopy(fileUuid: string, options: { size?: number } = {}) {
  const source = filePath(fileUuid);
  const size = Math.min(2000, Math.max(64, Math.trunc(options.size ?? 1200)));
  const id = randomUUID();
  const target = copyPath(id);
  const temp = `${target}.tmp`;
  await mkdir(join(filesDir(), "public-copies"), { recursive: true, mode: 0o700 });
  try {
    const info = await withPhotoSlot(async () =>
      sharp(source, { limitInputPixels: 100_000_000, failOn: "error" })
        .rotate()
        .resize(size, size, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(temp),
    );
    await rename(temp, target);
    return { id, type: "image/webp" as const, size: info.size, width: info.width, height: info.height };
  } catch {
    await rm(temp, { force: true });
    throw new HttpError(422, "validation", "This file cannot be used as a public photo.");
  }
}

/** Open a copy for sending. Gives 404 when the id is wrong or the copy was removed. */
export async function openPublicPhotoCopy(id: string) {
  const path = copyPath(id);
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) throw new HttpError(404, "not-found", "File not found.");
  return { type: "image/webp" as const, size: info.size, stream: createReadStream(path) };
}

/** Remove a copy; the private original is not touched. Removing a missing copy is fine. */
export async function deletePublicPhotoCopy(id: string) {
  await rm(copyPath(id), { force: true });
}
