import { readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

export function folderSize(dir, seen, deadline, { now = Date.now, readDir = readdirSync, stat = statSync } = {}) {
  const stack = [dir];
  let logical = 0, unique = 0, partial = false;
  while (stack.length) {
    if (now() >= deadline) { partial = true; break; }
    let entries;
    const current = stack.pop();
    try { entries = readDir(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (now() >= deadline) { partial = true; stack.length = 0; break; }
      if (entry.isSymbolicLink()) continue;
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) { stack.push(path); continue; }
      try {
        const file = stat(path, { bigint: true });
        const size = Number(file.size);
        logical += size;
        const id = file.ino === 0n ? path.toLowerCase() : `${file.dev}:${file.ino}`;
        if (!seen.has(id)) { seen.add(id); unique += size; }
      } catch { /* A file disappearing during the estimate is left out. */ }
    }
  }
  return { logical, unique, partial };
}
