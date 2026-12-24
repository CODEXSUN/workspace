import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, realpathSync } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import type { MultipartFile } from "@fastify/multipart";
import sharp from "sharp";
import { HttpError } from "../http/errors.ts";
import type { PrivateFileRule } from "@codexsun/contracts";
import { fileLimit } from "./rules.ts";

const invalid = (message: string) => new HttpError(422, "validation", message);
const MAX_PIXELS = 100_000_000;
let decoding = 0;
const waiting: Array<() => void> = [];
export async function withPhotoSlot<T>(work: () => Promise<T>): Promise<T> {
  if (decoding < 2) decoding++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try { return await work(); }
  finally {
    const next = waiting.shift();
    if (next) next(); else decoding--;
  }
}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const isFileId = (value: string) => uuidPattern.test(value);

// Resolve existing ancestors too, so a symlink cannot hide a public destination.
function canonical(path: string): string {
  const absolute = resolve(path);
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = dirname(absolute);
  return parent === absolute ? absolute : join(canonical(parent), basename(absolute));
}
export function validateFilesDir(root: string, configured = process.env.FILES_DIR) {
  if (!configured) return;
  const destination = canonical(configured);
  for (const folder of ["web", "dist"]) {
    const rel = relative(canonical(join(root, folder)), destination);
    if (!rel || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel)))
      throw new Error("FILES_DIR must be outside the application's web and dist folders.");
  }
}
export function filesDir(): string {
  if (!process.env.FILES_DIR) throw new HttpError(503, "files-unconfigured", "Set FILES_DIR to enable private file uploads.");
  return resolve(process.env.FILES_DIR);
}
/** Remove only server-created temporary uploads older than one day. */
export async function cleanTemporaryFiles(warn: (message: string) => void) {
  if (!process.env.FILES_DIR) return;
  const dir = filesDir();
  let names: string[];
  try { names = await readdir(dir); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") warn(`Private temporary cleanup failed: ${String(error)}`);
    return;
  }
  for (const name of names) {
    if (!name.endsWith(".tmp") || !isFileId(name.slice(0, -4))) continue;
    const path = join(dir, name);
    try {
      const info = await stat(path);
      if (info.isFile() && Date.now() - info.mtimeMs > 24 * 60 * 60 * 1000) await rm(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") warn(`Private temporary cleanup failed: ${String(error)}`);
    }
  }
}
export function filePath(uuid: string, thumb = false): string {
  if (!isFileId(uuid)) throw new HttpError(404, "not-found", "File not found.");
  return join(filesDir(), uuid + (thumb ? ".thumb" : ".data"));
}
export function cleanName(name: string): string {
  if (!name || /[\\/]/u.test(name) || name === "." || name === "..") throw invalid("Invalid file name.");
  const clean = name.replace(/[\u0000-\u001f\u007f]/gu, "").trim().slice(0, 190);
  if (!clean) throw invalid("Invalid file name.");
  return clean;
}
export function sniff(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
}
export async function storeUpload(part: MultipartFile, rule: PrivateFileRule) {
  const name = cleanName(part.filename);
  const dir = filesDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const uuid = randomUUID();
  const temp = join(dir, uuid + ".tmp");
  const data = filePath(uuid);
  const thumb = filePath(uuid, true);
  try {
    let total = 0;
    let type: string | undefined;
    let head = Buffer.alloc(0);
    const guard = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        total += chunk.length;
        if (!type) {
          head = Buffer.concat([head, chunk]);
          if (head.length < 12) return done();
          type = sniff(head);
          if (!type || (type === "application/pdf" && rule.kind !== "file")) return done(invalid("Unsupported file content."));
          chunk = head;
          head = Buffer.alloc(0);
        }
        if (total > fileLimit(rule, type)) return done(invalid("File exceeds the field size limit."));
        done(null, chunk);
      },
      flush(done) { done(type ? undefined : invalid("Unsupported file content.")); },
    });
    await pipeline(part.file, guard, createWriteStream(temp, { flags: "wx", mode: 0o600 }));
    if (part.file.truncated) throw invalid("File exceeds the field size limit.");
    const handle = await open(temp, "r");
    const prefix = Buffer.alloc(16);
    try { await handle.read(prefix, 0, prefix.length, 0); } finally { await handle.close(); }
    type = sniff(prefix);
    if (!type || (type === "application/pdf" && rule.kind !== "file")) throw invalid("Use a JPEG, PNG, WebP or permitted PDF file.");
    if ((await stat(temp)).size > fileLimit(rule, type)) throw invalid("File exceeds the field size limit.");
    if (type === "application/pdf") {
      const { rename } = await import("node:fs/promises");
      await rename(temp, data);
    } else {
      const format = type.slice(6) as "jpeg" | "png" | "webp";
      await withPhotoSlot(async () => {
        try {
          const metadata = await sharp(temp, { limitInputPixels: false }).metadata();
          if ((metadata.width ?? 0) * (metadata.height ?? 0) > MAX_PIXELS) throw invalid("The photo is too large.");
          const image = sharp(temp, { limitInputPixels: MAX_PIXELS, failOn: "error" }).rotate();
          await image.clone().resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).toFormat(format).toFile(data);
          await sharp(data).resize(320, 320, { fit: "inside", withoutEnlargement: true }).toFormat(format).toFile(thumb);
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw invalid("The image could not be decoded.");
        }
      });
    }
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(data)) hash.update(chunk);
    return { uuid, name, type, size: (await stat(data)).size, hash: hash.digest("hex") };
  } catch (error) {
    await Promise.all([rm(data, { force: true }), rm(thumb, { force: true })]);
    if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw invalid("File exceeds the field size limit.");
    throw error;
  } finally { await rm(temp, { force: true }); }
}
