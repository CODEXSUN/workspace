import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { MultipartFile } from "@fastify/multipart";
import sharp from "sharp";
import { filePath, storeUpload, withPhotoSlot } from "./storage.ts";

test("photos are oriented, stripped and resized while transparent signatures retain alpha", async () => {
  const dir = await mkdtemp(join(tmpdir(), "private-photo-test-"));
  const previous = process.env.FILES_DIR;
  process.env.FILES_DIR = dir;
  try {
    const upload = (bytes: Buffer, filename: string) => storeUpload({
      filename, file: Readable.from([bytes]),
    } as unknown as MultipartFile, { kind: "image", max: 1 });
    const input = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "red" } })
      .withMetadata({ orientation: 6 }).withExifMerge({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "11/1 6/1 0/1" } }).jpeg().toBuffer();
    assert.ok((await sharp(input).metadata()).exif);
    const photo = await upload(input, "phone.jpg");
    const metadata = await sharp(filePath(photo.uuid)).metadata();
    assert.equal(metadata.width, 1000);
    assert.equal(metadata.height, 2000);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.orientation, undefined);
    const thumb = await sharp(filePath(photo.uuid, true)).metadata();
    assert.equal(thumb.height, 320);
    const signature = await sharp({ create: { width: 8, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const saved = await upload(signature, "signature.png");
    assert.equal((await sharp(filePath(saved.uuid)).metadata()).hasAlpha, true);
    const pixels = await sharp(filePath(saved.uuid)).raw().toBuffer();
    assert.equal(pixels[3], 0);
  } finally {
    if (previous === undefined) delete process.env.FILES_DIR; else process.env.FILES_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test("large phone photos are accepted up to 100 megapixels and decoding is limited to two", async () => {
  const dir = await mkdtemp(join(tmpdir(), "private-large-photo-test-"));
  const previous = process.env.FILES_DIR;
  process.env.FILES_DIR = dir;
  try {
    const upload = (bytes: Buffer) => storeUpload({
      filename: "phone.jpg", file: Readable.from([bytes]),
    } as unknown as MultipartFile, { kind: "image", max: 1 });
    const large = await sharp({ create: { width: 8000, height: 6250, channels: 3, background: "blue" } }).jpeg().toBuffer();
    const saved = await upload(large);
    assert.equal((await sharp(filePath(saved.uuid)).metadata()).width, 2000);
    const oversized = Buffer.from(large);
    const sof = oversized.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(sof > 0);
    oversized.writeUInt16BE(10000, sof + 5);
    oversized.writeUInt16BE(10001, sof + 7);
    await assert.rejects(upload(oversized), /The photo is too large/);
    let active = 0, peak = 0;
    await Promise.all(Array.from({ length: 8 }, () => withPhotoSlot(async () => {
      peak = Math.max(peak, ++active);
      await delay(15);
      active--;
    })));
    assert.equal(peak, 2);
  } finally {
    if (previous === undefined) delete process.env.FILES_DIR; else process.env.FILES_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
