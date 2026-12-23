import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { uiRegistry } from "../../../packages/ui/src/registry.ts";

const root = resolve(import.meta.dirname, "../../..");
const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9]+/gu, "");

function rank(query, candidate) {
  const q = normalize(query);
  const c = normalize(candidate);
  if (q === c) return 0;
  if (c.startsWith(q) || q.startsWith(c)) return 1;
  let common = 0;
  while (common < q.length && common < c.length && q[common] === c[common]) common += 1;
  return 2 + Math.abs(q.length - common) + Math.abs(c.length - common);
}

function match(entry, query) {
  const terms = [entry.id, entry.name, ...entry.aliases].map(normalize);
  const q = normalize(query);
  return terms.includes(q);
}

export async function runUiFind(query) {
  if (!query?.trim()) throw new Error("Usage: pnpm cx ui find <code-or-name>");
  const entry = uiRegistry.find((item) => match(item, query));
  if (!entry) {
    const nearest = uiRegistry
      .map((item) => ({
        item,
        score: Math.min(...[item.id, item.name, ...item.aliases].map((term) => rank(query, term))),
      }))
      .sort((a, b) => a.score - b.score)
      .slice(0, 3)
      .map(({ item }) => `${item.id} ${item.name}`)
      .join("\n");
    throw new Error(`No UI block matches "${query}". Nearest matches:\n${nearest}`);
  }
  const patternPath = resolve(root, "packages/ui", entry.patternFile);
  const pattern = await readFile(patternPath, "utf8");
  const usage =
    pattern.match(/^## Minimal usage\s*\n```(?:tsx|ts)\s*\n([\s\S]*?)\n```/mu)?.[1] ?? "";
  const rules =
    pattern.match(/^## Rules\s*\n([\s\S]*?)(?=^## |$)/mu)?.[1]?.trim() ?? "See pattern file.";
  console.log(`ID: ${entry.id}`);
  console.log(`Name: ${entry.name}${entry.variant ? `-${entry.variant}` : ""}`);
  console.log(`Import: import { ${entry.exportName} } from "${entry.importPath}";`);
  console.log(`Usage:\n${usage}`);
  console.log(`Required props: ${entry.propsSummary}`);
  console.log(`Rules:\n${rules}`);
  console.log(`Pattern: packages/ui/${entry.patternFile}`);
}
