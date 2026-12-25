import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";

export const PORT_KEYS = ["API_PORT", "PORT", "WEB_PORT"];
const assignment = /^([ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*)("(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*'|[^#\r\n]*?)([ \t]*(?:#[^\r\n]*)?)(\r?)$/gm;

/** Parse only assignments. Keep the original text for every line we do not change. */
export function envEntries(text) {
  const entries = new Map();
  for (const match of text.matchAll(assignment)) {
    const raw = match[3];
    const quote = raw.startsWith('"') || raw.startsWith("'") ? raw[0] : "";
    entries.set(match[2], { value: quote ? raw.slice(1, -1) : raw, line: text.slice(0, match.index).split("\n").length });
  }
  return entries;
}

export function databaseName(main, worktree) {
  const clean = (value) => value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "worktree";
  const base = clean(main.replace(/_dev$/i, ""));
  const name = clean(worktree);
  const plain = `${base}_wt_${name}`;
  // Hash changed spellings as well as truncated names so distinct names cannot collapse.
  const needsHash = plain.length + 4 > 64 || base !== main.replace(/_dev$/i, "").toLowerCase() || name !== worktree.toLowerCase();
  if (!needsHash) return `${plain}_dev`;
  const hash = createHash("sha256").update(`${main}\0${worktree}`).digest("hex").slice(0, 10);
  return `${plain.slice(0, 49).replace(/_+$/g, "")}_${hash}_dev`;
}

export function replacePortUrls(value, ports) {
  return value.replace(/((?:https?|wss?):\/\/(?:\[[^\]]+\]|[^/\s:'",]+):)(\d+)\b/gi,
    (all, prefix, port) => ports.has(Number(port)) ? prefix + ports.get(Number(port)) : all);
}

export function rewriteEnv(text, values, ports) {
  return text.replace(assignment, (all, prefix, key, raw, suffix, end) => {
    const quote = raw.startsWith('"') || raw.startsWith("'") ? raw[0] : "";
    const value = quote ? raw.slice(1, -1) : raw;
    const next = values.has(key) ? String(values.get(key))
      : /(?:URL|ORIGIN|PROXY)/i.test(key) ? replacePortUrls(value, ports) : value;
    return next === value ? all : prefix + quote + next + quote + suffix + end;
  });
}

export function configuredPorts(entries) {
  return PORT_KEYS.flatMap(key => {
    const value = entries.get(key)?.value;
    return value && /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 65535 ? [[key, Number(value)]] : [];
  });
}

export function portAvailable(port) {
  return new Promise(resolve => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** Reserve across the entire add operation, including ports allocated for earlier apps. */
export async function allocatePort(used, available = portAvailable, start = 20000) {
  for (let port = start; port <= 65535; port++) {
    if (used.has(port)) continue;
    if (await available(port)) { used.add(port); return port; }
    used.add(port);
  }
  throw new Error("No free development port found");
}

export async function planEnv(text, mainName, worktree, used, available = portAvailable) {
  const entries = envEntries(text), values = new Map(), ports = new Map();
  if (entries.has("DB_NAME")) values.set("DB_NAME", databaseName(mainName, worktree));
  for (const [key, old] of configuredPorts(entries)) {
    const next = await allocatePort(used, available);
    values.set(key, next);
    if (!ports.has(old)) ports.set(old, next);
  }
  return { text: rewriteEnv(text, values, ports), values, ports };
}

/** Copy once. An existing file is inspected for a shared database and left intact. */
export async function createWorktreeEnv(source, target, worktree, used, available = portAvailable) {
  if (!existsSync(source)) return { kind: "missing" };
  const original = readFileSync(source, "utf8");
  const main = envEntries(original).get("DB_NAME")?.value;
  const existing = () => {
    const entry = envEntries(readFileSync(target, "utf8")).get("DB_NAME");
    return { kind: "existing", shared: Boolean(entry && main && entry.value.toLowerCase() === main.toLowerCase()), entry };
  };
  if (existsSync(target)) return existing();
  const plan = await planEnv(original, main, worktree, used, available);
  try { writeFileSync(target, plan.text, { flag: "wx" }); }
  catch (error) { if (error.code === "EEXIST") return existing(); throw error; }
  return { kind: "created", ...plan };
}

/** Update the literal Vite ports used by existing apps in the newly created worktree. */
export async function rewriteWebConfig(text, ports, used, available = portAvailable) {
  const match = /\bport\s*:\s*(\d+)(\s*\+\s*1)?\b/.exec(text);
  if (match) {
    const old = Number(match[1]) + (match[2] ? 1 : 0);
    if (!ports.has(old)) ports.set(old, await allocatePort(used, available));
    text = text.replace(match[0], match[0].replace(/\d+(?:\s*\+\s*1)?$/, String(ports.get(old))));
  }
  return replacePortUrls(text, ports);
}
