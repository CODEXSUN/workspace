import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { marker, root, stubRoot, templateRoot } from "./paths.ts";
import { fail, render } from "./text.ts";
import type { AppConfig } from "./types.ts";

/** Reading templates and stubs, and writing a plan of files safely (formatted, never over your edits). */

export async function walk(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else files.push(path);
  }
  return files;
}

export async function template(path: string, values: Record<string, string | number>) {
  return render(await readFile(join(templateRoot, path), "utf8"), values);
}

/** Reads a stub: the app's published copy (apps/<app>/stubs/<group>/<name>.stub) wins over the default. */
export async function stub(
  appRoot: string,
  group: string,
  name: string,
  values: Record<string, string | number>,
) {
  const own = join(appRoot, "stubs", group, `${name}.stub`);
  const path = existsSync(own) ? own : join(stubRoot, group, `${name}.stub`);
  return render(await readFile(path, "utf8"), values);
}

/** Hash of a file with line endings ignored (git on Windows may turn LF into CRLF). */
export const hash = (text: string) =>
  createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");

/**
 * Writes the plan. With a manifest (apps/<app>/.cx/generated.json) --force only replaces files that are still exactly
 * what cx last wrote; files someone edited are kept and listed. Files with the cx marker are always regenerated.
 */
/**
 * Generated code goes through Biome (format + import order) before it is compared or written, so a file that
 * Biome later touches still counts as "not edited" and --force can replace it. Falls back to the raw text.
 */
export const biomeBin = join(root, "node_modules/@biomejs/biome/bin/biome");

export function tidy(path: string, content: string): string {
  if (!/\.(ts|tsx|json)$/u.test(path) || !existsSync(biomeBin)) return content;
  try {
    const out = execFileSync(
      process.execPath,
      [biomeBin, "check", "--write", `--stdin-file-path=${relative(root, path)}`],
      {
        input: content,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    return out.trim() ? out : content;
  } catch {
    return content;
  }
}

export async function writePlan(
  plan: Map<string, string>,
  dryRun: boolean,
  force: boolean,
  manifestPath?: string,
) {
  const conflicts: string[] = [];
  const kept: string[] = [];
  const changes: Array<{ path: string; content: string }> = [];
  const manifest: Record<string, string> =
    manifestPath && existsSync(manifestPath)
      ? (JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, string>)
      : {};
  const key = (path: string) => relative(root, path).replaceAll("\\", "/");
  for (const [path, raw] of plan) {
    // Templates may be checked out with CRLF (git on Windows): compare and write LF only.
    const content = tidy(path, raw.replaceAll("\r\n", "\n"));
    const exists = existsSync(path);
    const current = exists ? await readFile(path, "utf8") : undefined;
    if (current?.replaceAll("\r\n", "\n") === content) {
      if (manifestPath) manifest[key(path)] = hash(content);
      continue;
    }
    const generatedManifest =
      path.endsWith("cx.app.json") &&
      (() => {
        try {
          const value = JSON.parse(current ?? "") as Partial<AppConfig> & { generatedBy?: string };
          return (
            value.generatedBy === "cx" ||
            (typeof value.name === "string" &&
              Array.isArray(value.entities) &&
              Number.isInteger(value.port))
          );
        } catch {
          return false;
        }
      })();
    const replaceable = current?.includes(marker) || generatedManifest;
    if (exists && !force && !replaceable) {
      conflicts.push(`${relative(root, path)} already exists; use --force to replace it`);
      continue;
    }
    if (exists && force && !replaceable && manifestPath) {
      const unedited =
        manifest[key(path)] !== undefined && manifest[key(path)] === hash(current ?? "");
      if (!unedited) {
        kept.push(relative(root, path));
        continue;
      }
    }
    changes.push({ path, content });
  }
  if (conflicts.length) fail(conflicts.join("\n"));
  if (kept.length) console.log(`kept (edited in the app, not replaced):\n  ${kept.join("\n  ")}`);
  if (dryRun) {
    console.log(
      changes.length
        ? changes.map(({ path }) => `would write ${relative(root, path)}`).join("\n")
        : "No changes.",
    );
    return;
  }
  for (const { path, content } of changes) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, "utf8");
    if (manifestPath) manifest[key(path)] = hash(content);
    console.log(`wrote ${relative(root, path)}`);
  }
  if (manifestPath) {
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }
  if (!changes.length) console.log("No changes.");
}
