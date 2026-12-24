import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * cx check <app>: proves every module still follows the locked pattern (D034/D035). Run it before every commit.
 * A rule can be skipped on one line only, with a reason a reviewer can read: `// cx-allow: <reason>`.
 */

type Issue = { file: string; line: number; rule: string };
type Module = {
  slug: string;
  kind?: string;
  routes?: boolean;
  repository?: boolean;
  migrations?: string[];
  fields?: Array<{ name: string; type: string; optional?: boolean; unique?: boolean; prefix?: string; yearly?: boolean }>;
};

const COMMON = [
  "id",
  "uuid",
  "is_active",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "deleted_at",
];
const MODULE_FILES = ["module", "service", "migration", "seed", "test"];
/** Files cx owns completely: change them only by running cx again. */
const CX_OWNED = ["api/src/modules/index.ts", "web/src/generated/routes.tsx"];
const WEB_IMPORTS = [
  /^react(-dom)?(\/|$)/u,
  /^@codexsun\/(ui\/web|contracts)$/u,
  /^lucide-react$/u,
  /^\.\.?\//u,
];

export function checkApp(root: string, appSlug: string): number {
  const appRoot = join(root, "apps", appSlug);
  const configPath = join(appRoot, "cx.app.json");
  if (!existsSync(configPath)) throw new Error(`App ${appSlug} does not exist.`);
  const config = JSON.parse(readFileSync(configPath, "utf8")) as { entities: Module[] };
  const modules = config.entities.filter((item) => item.kind === "module");
  const known = new Set(modules.map((item) => item.slug));
  const manifestPath = join(appRoot, ".cx/generated.json");
  const manifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, string>)
    : {};
  const issues: Issue[] = [];
  const allowed: Issue[] = [];
  const rel = (path: string) => relative(root, path).replaceAll("\\", "/");
  const add = (path: string, line: number, rule: string) =>
    issues.push({ file: rel(path), line, rule });

  /** Runs a line rule over a file; lines marked `cx-allow:` are listed instead of failing. */
  const scan = (path: string, test: (line: string) => string | undefined) => {
    if (!existsSync(path)) return;
    readFileSync(path, "utf8")
      .split(/\r?\n/u)
      .forEach((line, index) => {
        const rule = test(line);
        if (!rule) return;
        if (line.includes("cx-allow:")) allowed.push({ file: rel(path), line: index + 1, rule });
        else add(path, index + 1, rule);
      });
  };

  // 1. Only modules made by cx: every module folder must be in cx.app.json.
  for (const base of ["api/src/modules", "web/src/modules", "shared"]) {
    const dir = join(appRoot, base);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isDirectory() && entry.name !== "node_modules" && !known.has(entry.name))
        add(join(dir, entry.name), 0, "module not made by cx — use: pnpm cx make module");
  }

  for (const module of modules) {
    const m = module.slug;
    const apiDir = join(appRoot, "api/src/modules", m);
    const contract = join(appRoot, "shared", m, `${m}.contract.ts`);
    const later = (module.migrations ?? []).map((name) => join(apiDir, "migrations", `${name}.ts`));

    // 2. Same files in every module, nothing else.
    const expected = [
      contract,
      ...MODULE_FILES.map((part) => join(apiDir, `${m}.${part}.ts`)),
      ...(module.routes ? [join(apiDir, `${m}.routes.ts`)] : []),
      ...(module.repository ? [join(apiDir, `${m}.repository.ts`)] : []),
      ...later,
      ...["api.ts", "list.page.tsx", "form.page.tsx"].map((name) =>
        join(appRoot, "web/src/modules", m, name),
      ),
    ];
    for (const path of expected)
      if (!existsSync(path)) add(path, 0, "missing module file — run cx again");
    if (existsSync(apiDir))
      for (const entry of readdirSync(apiDir, { withFileTypes: true })) {
        const path = join(apiDir, entry.name);
        if (entry.isDirectory() && entry.name === "migrations") {
          for (const file of readdirSync(path))
            if (!later.includes(join(path, file)))
              add(join(path, file), 0, "migration not made by cx — use: pnpm cx make migration");
        } else if (!expected.includes(path))
          add(
            path,
            0,
            "file outside the module pattern — use service, routes (--routes) or repository (--repository)",
          );
      }

    // 3. Contract: fields only through field.*; never the common fields.
    scan(contract, (line) => {
      if (/\bz\.(?!input\b|output\b|infer\b)[A-Za-z]+\(/u.test(line))
        return "contract rule written by hand — use field.*";
      if (new RegExp(`^\\s*(${COMMON.join("|")})\\s*:`, "u").test(line))
        return "common field in contract — it is added for you";
      return undefined;
    });

    const contractText = existsSync(contract) ? readFileSync(contract, "utf8") : "";
    const migrationText = existsSync(join(apiDir, `${m}.migration.ts`))
      ? readFileSync(join(apiDir, `${m}.migration.ts`), "utf8")
      : "";
    const moduleText = existsSync(join(apiDir, `${m}.module.ts`))
      ? readFileSync(join(apiDir, `${m}.module.ts`), "utf8")
      : "";
    for (const field of module.fields ?? []) {
      if (field.optional && !new RegExp(`\\b${field.name}:\\s*field\\.optional\\(`, "u").test(contractText))
        add(contract, 0, `optional field ${field.name} must use field.optional(...)`);
      if (field.type !== "code" && field.unique && !new RegExp(`column\\.[a-zA-Z]+\\([\\s\\S]*?${field.name}[\\s\\S]*?true\\)`, "u").test(migrationText))
        add(join(apiDir, `${m}.migration.ts`), 0, `unique field ${field.name} must use a unique column helper`);
      if (field.type === "code") {
        if (!contractText.includes(`${field.name}: field.code()`)) add(contract, 0, `generated code field ${field.name} must use field.code()`);
        if (!migrationText.includes(`column.code("${field.name}"`)) add(join(apiDir, `${m}.migration.ts`), 0, `generated code field ${field.name} must use column.code()`);
        if (!moduleText.includes(`autoCode("${field.name}"`)) add(join(apiDir, `${m}.module.ts`), 0, `generated code field ${field.name} must use autoCode()`);
      }
    }

    // 4. Migrations: createTable / extendTable with column.* only; never the common columns; always a down step.
    for (const path of [join(apiDir, `${m}.migration.ts`), ...later]) {
      if (existsSync(path) && !/\bdown:/u.test(readFileSync(path, "utf8")))
        add(path, 0, "migration without a down step — rollback needs { up, down }");
      scan(path, (line) => {
        if (/\.(addColumn|alterTable|dropColumn|modifyColumn)\(|schema\.createTable/u.test(line))
          return "raw table change — use createTable / extendTable with column.*";
        if (new RegExp(`column\\.[a-zA-Z]+\\("(${COMMON.join("|")})"`, "u").test(line))
          return "common column in migration — it is added for you";
        return undefined;
      });
    }

    // 5. Writes go through the service (permissions + history in one transaction), never straight to the table.
    for (const part of ["service", "routes"])
      scan(join(apiDir, `${m}.${part}.ts`), (line) =>
        /\.(insertInto|updateTable|deleteFrom)\(/u.test(line)
          ? "direct table write — use the service (history + permissions)"
          : undefined,
      );

    // 6. Every extra route checks a permission.
    const routesFile = join(apiDir, `${m}.routes.ts`);
    if (existsSync(routesFile)) {
      const text = readFileSync(routesFile, "utf8");
      const calls = [...text.matchAll(/\bapp\.(get|post|put|patch|delete)\s*[<(]/gu)];
      calls.forEach((call, index) => {
        const block = text.slice(call.index, calls[index + 1]?.index ?? text.length);
        if (!/preHandler:\s*can\(/u.test(block)) {
          const line = text.slice(0, call.index).split("\n").length;
          if (!block.split("\n")[0]?.includes("cx-allow:"))
            add(routesFile, line, 'route without a permission — add preHandler: can("…")');
        }
      });
    }

    // 7. Web: talk to the API only through api.ts; import only the UI kit, contracts and this app's shared contracts.
    const webDir = join(appRoot, "web/src/modules", m);
    for (const name of ["api.ts", "list.page.tsx", "form.page.tsx"])
      scan(join(webDir, name), (line) => {
        if (/\bfetch\(/u.test(line)) return "fetch in a page — use the module's api.ts";
        const from =
          line.match(/^\s*import\s.*\sfrom\s+"([^"]+)"/u)?.[1] ??
          line.match(/^\s*from\s+"([^"]+)"/u)?.[1];
        if (
          from &&
          !WEB_IMPORTS.some((rule) => rule.test(from)) &&
          !from.startsWith(`@${appSlug}/shared/`)
        )
          return `web import "${from}" — only @codexsun/ui/web, @codexsun/contracts, @${appSlug}/shared/*`;
        return undefined;
      });
  }

  // 8. Files cx owns are never edited by hand.
  for (const file of CX_OWNED) {
    const path = join(appRoot, file);
    const key = rel(path);
    if (existsSync(path) && manifest[key] && manifest[key] !== hash(readFileSync(path, "utf8")))
      add(path, 0, "cx-owned file edited by hand — revert it and run cx again");
  }

  for (const item of allowed) console.log(`allowed  ${item.file}:${item.line}  ${item.rule}`);
  for (const item of issues)
    console.log(`FAIL     ${item.file}${item.line ? `:${item.line}` : ""}  ${item.rule}`);
  console.log(
    `${appSlug}: ${modules.length} module(s), ${issues.length} problem(s)${allowed.length ? `, ${allowed.length} allowed by cx-allow` : ""}.`,
  );
  return issues.length;
}

function hash(content: string) {
  return createHash("sha256").update(content.replaceAll("\r\n", "\n")).digest("hex");
}
