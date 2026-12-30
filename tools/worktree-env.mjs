import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";

export const PORT_KEYS = ["API_PORT", "PORT", "WEB_PORT"];
const assignment = /^([ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*)("(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*'|`(?:\\.|[^`\\\r\n])*`|[^#\r\n]*?)([ \t]*(?:#[^\r\n]*)?)(\r?)$/gm;

/** Parse only assignments. Keep the original text for every line we do not change. */
export function envEntries(text) {
  const entries = new Map();
  for (const match of text.matchAll(assignment)) {
    const raw = match[3];
    const quote = ['"', "'", "`"].includes(raw[0]) ? raw[0] : "";
    const malformedQuote = Boolean(quote && (raw.length < 2 || !raw.endsWith(quote)));
    let value = quote && !malformedQuote ? raw.slice(1, -1) : raw.trim();
    if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    entries.set(match[2], { value, unsupported: malformedQuote, line: text.slice(0, match.index).split("\n").length });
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

const localDatabaseKeys = ["DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD"];
const isLoopbackHost = value => ["localhost", "127.0.0.1", "::1"].includes(String(value ?? "").trim().toLowerCase());
const safeFallbackKeys = new Set([
  ...localDatabaseKeys, "DB_NAME", "PORT", "API_PORT", "WEB_PORT", "HOST", "APP_NAME", "LOG_LEVEL", "NODE_ENV",
  "DEV_ACTOR", "QUEUE", "BACKUP_DIR", "OVERDUE_REPORT_MINUTES", "OVERDUE_QUESTION_MINUTES",
  "SMALL_WORK_REMINDERS", "LIVE_UNTOUCHED_ENABLED", "CODITZ_IMERGE_MERGE",
]);
function encodedEnvValue(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
function localDatabaseEnvValue(value) {
  const text = String(value);
  if (/[\r\n]/.test(text)) return null;
  // Dotenv single quotes preserve backslashes, hashes, and double quotes literally.
  if (!text.includes("'")) return `'${text}'`;
  // Double quotes are safe only when dotenv won't interpret or retain an escape.
  if (!text.includes('"') && !/\\[nr]/.test(text)) return `"${text}"`;
  return null;
}
function setEnvValue(text, key, value, encode = encodedEnvValue) {
  let found = false;
  const updated = text.replace(assignment, (line, prefix, name, _raw, suffix, end) => {
    if (name !== key) return line;
    found = true;
    return `${prefix}${encode(value)}${suffix}${end}`;
  });
  if (found) return updated;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  return `${updated}${updated && !updated.endsWith("\n") ? newline : ""}${key}=${encode(value)}${newline}`;
}

function localDatabaseOverlay(example, localEnv) {
  const entries = envEntries(localEnv);
  if (!isLoopbackHost(entries.get("DB_HOST")?.value)) return { text: example, skipped: "remote" };
  const copied = localDatabaseKeys.filter(key => entries.has(key)).map(key => [key, entries.get(key).value]);
  if (localDatabaseKeys.some(key => entries.get(key)?.unsupported) || copied.some(([, value]) => localDatabaseEnvValue(value) === null))
    return { text: example, skipped: "unsupported" };
  let result = example;
  for (const [key, value] of copied) result = setEnvValue(result, key, value, localDatabaseEnvValue);
  return { text: result, skipped: null };
}
/** Start from the tracked example; copy only round-trippable local DB credentials. */
export function mergeLocalDatabaseAccess(example, localEnv) { return localDatabaseOverlay(example, localEnv).text; }

/** Repos without an example get an allowlisted local template, never copied tokens or app passwords. */
function safeFallback(localEnv) {
  const entries = envEntries(localEnv);
  const localDatabase = isLoopbackHost(entries.get("DB_HOST")?.value);
  const unsupported = localDatabase && localDatabaseKeys.some(key => entries.get(key)?.unsupported ||
    (entries.has(key) && localDatabaseEnvValue(entries.get(key).value) === null));
  const lines = [];
  for (const [key, { value }] of entries) {
    if (localDatabaseKeys.includes(key) && (!localDatabase || unsupported)) continue;
    if (!safeFallbackKeys.has(key) || (/(?:token|secret|password|api[_-]?key)/i.test(key) && key !== "DB_PASSWORD")) continue;
    lines.push(`${key}=${localDatabaseKeys.includes(key) ? localDatabaseEnvValue(value) : encodedEnvValue(value)}`);
  }
  return { text: lines.length ? `${lines.join("\n")}\n` : "", skipped: unsupported ? "unsupported" : localDatabase ? null : "remote" };
}
export function safeFallbackEnv(localEnv) { return safeFallback(localEnv).text; }

export function configuredPorts(entries) {
  return PORT_KEYS.flatMap(key => {
    const value = entries.get(key)?.value;
    return value && /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 65535 ? [[key, Number(value)]] : [];
  });
}

function bindAvailable(port, host, ipv6Only = host.includes(":")) {
  return new Promise(resolve => {
    const server = createServer();
    server.once("error", error => resolve(host.includes(":") &&
      ["EAFNOSUPPORT", "EADDRNOTAVAIL", "EPROTONOSUPPORT", "ENODEV"].includes(error.code)));
    server.listen({ port, host, exclusive: true, ipv6Only }, () => server.close(() => resolve(true)));
  });
}

export async function portAvailable(port) {
  for (const host of ["127.0.0.1", "0.0.0.0", "::1", "::"]) {
    if (!(await bindAvailable(port, host))) return false;
  }
  // A server without a host listens on "::" for both families; only the same kind of bind sees it on Windows.
  return bindAvailable(port, "::", false);
}

export async function allocatePortPair(used, available = portAvailable, start = 20000) {
  for (let port = start; port < 65535; port++) {
    if (used.has(port) || used.has(port + 1)) continue;
    if (!(await available(port)) || !(await available(port + 1))) continue;
    used.add(port); used.add(port + 1);
    return port;
  }
  throw new Error("No free development port pair found");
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
    const paired = key === "WEB_PORT" && values.has("PORT") && old === Number(entries.get("PORT")?.value) + 1;
    const next = paired ? values.get("PORT") + 1
      : key === "PORT" ? await allocatePortPair(used, available) : await allocatePort(used, available);
    values.set(key, next);
    if (!ports.has(old)) ports.set(old, next);
  }
  let rewritten = rewriteEnv(text, values, ports);
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  if (entries.has("BACKUP_DIR")) {
    rewritten = rewritten.replace(assignment, (all, prefix, key, raw, suffix, end) =>
      key === "BACKUP_DIR" ? `${prefix}${suffix}${end}` : all);
  } else {
    rewritten += `${rewritten && !rewritten.endsWith("\n") ? newline : ""}BACKUP_DIR=${newline}`;
  }
  rewritten = `# Set a private BACKUP_DIR before running backups${newline}${rewritten}`;
  return { text: rewritten, values, ports };
}

/** Copy once. An existing file is inspected for a shared database and left intact. */
export async function createWorktreeEnv(source, target, worktree, used, available = portAvailable, localPath) {
  if (!existsSync(source)) return { kind: "missing" };
  const sourceText = readFileSync(source, "utf8");
  const localText = localPath && existsSync(localPath) ? readFileSync(localPath, "utf8") : sourceText;
  const localHost = envEntries(localText).get("DB_HOST")?.value;
  const isExample = source.endsWith(".env.example");
  const overlay = isExample ? localDatabaseOverlay(sourceText, localText)
    : source.endsWith(".env") ? safeFallback(sourceText) : { text: sourceText, skipped: null };
  const original = overlay.text;
  const main = envEntries(localText).get("DB_NAME")?.value ?? envEntries(sourceText).get("DB_NAME")?.value;
  const existing = () => {
    const entry = envEntries(readFileSync(target, "utf8")).get("DB_NAME");
    return { kind: "existing", shared: Boolean(entry && main && entry.value.toLowerCase() === main.toLowerCase()), entry };
  };
  if (existsSync(target)) return existing();
  const plan = await planEnv(original, main, worktree, used, available);
  try { writeFileSync(target, plan.text, { flag: "wx" }); }
  catch (error) { if (error.code === "EEXIST") return existing(); throw error; }
  return {
    kind: "created",
    remoteDatabaseSkipped: overlay.skipped === "remote" && Boolean(localHost),
    localDatabaseUnsupported: overlay.skipped === "unsupported",
    ...plan,
  };
}

/** Fixed Vite ports or proxy targets still refer to the main server. */
export function hasFixedWebPort(text) {
  return /\bport\s*:\s*\d+|https?:\/\/(?:127\.0\.0\.1|localhost):\d+/i.test(text);
}
