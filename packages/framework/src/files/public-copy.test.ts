import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { createPublicPhotoCopy, deletePublicPhotoCopy, openPublicPhotoCopy } from "./public-copy.ts";

test("a public copy is small, clean, separate from the original and removable", async () => {
  const before = process.env.FILES_DIR;
  const dir = await mkdtemp(join(tmpdir(), "public-copy-"));
  process.env.FILES_DIR = dir;
  try {
    const uuid = randomUUID();
    const original = await sharp({ create: { width: 1800, height: 900, channels: 3, background: "#336699" } })
      .withExif({ IFD0: { Copyright: "PRIVATE-NAME" } })
      .jpeg()
      .toBuffer();
    await writeFile(join(dir, `${uuid}.data`), original);
    const copy = await createPublicPhotoCopy(uuid, { size: 600 });
    assert.notEqual(copy.id, uuid);
    assert.deepEqual([copy.width, copy.height, copy.type], [600, 300, "image/webp"]);
    const opened = await openPublicPhotoCopy(copy.id);
    const chunks: Buffer[] = [];
    for await (const chunk of opened.stream) chunks.push(chunk as Buffer);
    const bytes = Buffer.concat(chunks);
    assert.equal(bytes.length, opened.size);
    assert.equal((await sharp(bytes).metadata()).exif, undefined);
    assert(!bytes.includes("PRIVATE-NAME"));
    await assert.rejects(openPublicPhotoCopy(uuid), { statusCode: 404 });
    for (const bad of ["../secret", "", `${copy.id}/..`, "x"]) await assert.rejects(openPublicPhotoCopy(bad), { statusCode: 404 });
    await deletePublicPhotoCopy(copy.id);
    await deletePublicPhotoCopy(copy.id);
    await assert.rejects(openPublicPhotoCopy(copy.id), { statusCode: 404 });
    assert.deepEqual(await readFile(join(dir, `${uuid}.data`)), original);

    const pdf = randomUUID();
    await writeFile(join(dir, `${pdf}.data`), "%PDF-1.7 not a photo");
    await assert.rejects(createPublicPhotoCopy(pdf), { statusCode: 422 });
    await assert.rejects(createPublicPhotoCopy(randomUUID()), { statusCode: 422 });
    assert.deepEqual(await readdir(join(dir, "public-copies")), []);
  } finally {
    if (before === undefined) delete process.env.FILES_DIR;
    else process.env.FILES_DIR = before;
    await rm(dir, { recursive: true, force: true });
  }
});
