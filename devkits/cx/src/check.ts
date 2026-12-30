import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { camel } from "./core/text.ts";
import { tickName } from "./module-lines.ts";

/**
 * cx check <app>: proves every module still follows the locked pattern (D034/D035). Run it before every commit.
 * A rule can be skipped on one line only, with a reason a reviewer can read: `// cx-allow: <reason>`.
 */

type Issue = { file: string; line: number; rule: string };
type Module = {
  slug: string;
  group?: string;
  reservedDefault?: boolean;
  referenceData?: boolean;
  kind?: string;
  lineOf?: string;
  desk?: string;
  routes?: boolean;
  repository?: boolean;
  migrations?: string[];
  fields?: Array<{
    name: string;
    type: string;
    optional?: boolean;
    unique?: boolean;
    prefix?: string;
    yearly?: boolean;
    ref?: string;
    sample?: string;
    min?: number;
    max?: number;
  }>;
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
  /^@tanstack\/react-(?:query|router)$/u,
  /^@codexsun\/(ui\/web|contracts)$/u,
  /^lucide-react$/u,
  /^\.\.?\//u,
];

function sourceFiles(dir: string, includeCss = false): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : sourceFiles(path, includeCss);
    return /\.[cm]?[jt]sx?$/u.test(entry.name) || (includeCss && entry.name.endsWith(".css"))
      ? [path]
      : [];
  });
}

/** Match only the tick expression emitted by cx, allowing formatter whitespace. */
function tickExpressionPattern(module: Module, field: NonNullable<Module["fields"]>[number]) {
  const schema = tickName(module.slug, field.name) + "Schema";
  const checked =
    "field.lines(" +
    schema +
    (field.min === undefined ? "" : ", { min: " + field.min + " }") +
    ")" +
    (field.max === undefined ? "" : ".max(" + field.max + ")");
  const prefix =
    field.name +
    ": z.union([z.array(z.string()), field.lines(" +
    schema +
    ")]).transform((rows) => rows.map((row) => ";
  const ternary = 'typeof row === "string" ? { code: row } : row';
  const suffix = ")).pipe(" + checked + ")";
  const pattern = (expression: string) =>
    Array.from(expression.replace(/\s+/gu, ""), (char) =>
      "\\^$.*+?()[]{}|".includes(char) ? "\\" + char : char,
    ).join("\\s*");
  return new RegExp(
    "\\b(?:" +
      pattern(prefix + ternary + suffix) +
      "|" +
      pattern(prefix + "(" + ternary + ")" + suffix) +
      ")",
    "gu",
  );
}

export function checkApp(root: string, appSlug: string): number {
  const appsRoot = join(root, "apps");
  if (!existsSync(appsRoot)) throw new Error(`App ${appSlug} does not exist.`);
  const directAppRoot = join(appsRoot, appSlug);
  const appRoot = existsSync(join(directAppRoot, "cx.app.json"))
    ? directAppRoot
    : readdirSync(appsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(appsRoot, entry.name))
        .find((candidate) => {
          const candidateConfig = join(candidate, "cx.app.json");
          if (!existsSync(candidateConfig)) return false;
          const parsed = JSON.parse(readFileSync(candidateConfig, "utf8")) as { name?: string };
          return parsed.name === appSlug;
        });
  if (!appRoot) throw new Error(`App ${appSlug} does not exist.`);
  const configPath = join(appRoot, "cx.app.json");
  const config = JSON.parse(readFileSync(configPath, "utf8")) as { entities: Module[] };
  const modules = config.entities.filter((item) => item.kind === "module");
  const known = new Set(modules.map((item) => item.slug));
  const bySlug = new Map(modules.map((item) => [item.slug, item]));
  const manifestPath = join(appRoot, ".cx/generated.json");
  const manifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, string>)
    : {};
  const issues: Issue[] = [];
  const allowed: Issue[] = [];
  const warnings: Issue[] = [];
  const rel = (path: string) => relative(root, path).replaceAll("\\", "/");
  const add = (path: string, line: number, rule: string) =>
    issues.push({ file: rel(path), line, rule });

  const deskShell = join(appRoot, "web/src/desks/desk-shell.tsx");
  if (existsSync(deskShell)) {
    const lines = readFileSync(deskShell, "utf8").split(/\r?\n/u);
    const index = lines.findIndex((line) =>
      /^\s*(?:function\s+greeting\b|(?:const|let)\s+greeting\s*=)/u.test(line),
    );
    if (index >= 0)
      warnings.push({
        file: rel(deskShell),
        line: index + 1,
        rule: "desk-shell has its own greeting; use the shared OverviewTop block",
      });
  }

  /** Runs a line rule over a file; lines marked `cx-allow:` are listed instead of failing. */
  const scan = (path: string, test: (line: string, index: number) => string | undefined) => {
    if (!existsSync(path)) return;
    readFileSync(path, "utf8")
      .split(/\r?\n/u)
      .forEach((line, index) => {
        const rule = test(line, index);
        if (!rule) return;
        if (line.includes("cx-allow:")) allowed.push({ file: rel(path), line: index + 1, rule });
        else add(path, index + 1, rule);
      });
  };

  // Lines are edited through their parent's form and never have their own desk or API.
  const webFiles = sourceFiles(join(appRoot, "web/src"));
  const apiFiles = sourceFiles(join(appRoot, "api/src"));
  const navigationPath = join(appRoot, "web/src/navigation.ts");
  if (existsSync(navigationPath)) add(navigationPath, 0, "remove app-owned navigation.ts and use TanStack Router");
  for (const path of webFiles) {
    scan(path, (line) => /\bwindow\s*\.\s*history\s*\.\s*(?:pushState|replaceState|go)\s*\(/u.test(line)
      ? "use TanStack Router instead of writing window.history"
      : undefined,
    );
  }
  for (const path of sourceFiles(join(appRoot, "web/src"), true)) {
    if (path.endsWith(".css")) {
      const source = readFileSync(path, "utf8");
      const selector = /([^{}]*\[data-cx\s*=\s*["']?list-page["']?\][^{}]*)\{([^{}]*)\}/giu;
      for (const match of source.matchAll(selector)) {
        if (!/(?:^|[;{])\s*(?:min-|max-)?width\s*:/imu.test(match[2] ?? "")) continue;
        const position = match.index ?? 0;
        const line = source.slice(0, position).split("\n").length;
        add(path, line, "list-page width must come from the shared WorkspaceCanvas");
      }
      continue;
    }
    if (!/\.tsx?$/u.test(path)) continue;
    const source = readFileSync(path, "utf8");
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (ts.isIdentifier(node.tagName) && node.tagName.text === "WorkspaceCanvas") {
          const width = node.attributes.properties.find(
            (attribute) =>
              ts.isJsxAttribute(attribute) &&
              ts.isIdentifier(attribute.name) &&
              attribute.name.text === "width",
          );
          if (width && ts.isJsxAttribute(width)) {
            const value = width.initializer;
            const isDefault =
              !!value &&
              (ts.isStringLiteral(value)
                ? value.text === "default"
                : ts.isJsxExpression(value) &&
                  !!value.expression &&
                  ts.isStringLiteral(value.expression) &&
                  value.expression.text === "default");
            if (!isDefault) {
              const line = file.getLineAndCharacterOfPosition(width.getStart(file)).line + 1;
              add(path, line, "WorkspaceCanvas width must use the shared default for app pages");
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  for (const path of sourceFiles(join(appRoot, "web/src"), true)) {
    scan(path, (line) =>
      /@page\b|@media\s+print\b|\b(?:210|297)mm\b|\bsize\s*:\s*A4\b/iu.test(line)
        ? "use PrintLayout and PrintSheet for print styles and A4 sizes"
        : undefined,
    );
    if (path.endsWith("print.page.tsx")) {
      const source = readFileSync(path, "utf8");
      if (!/<PrintLayout\b/u.test(source) || !/<PrintSheet\b/u.test(source))
        add(path, 0, "print pages must use PrintLayout and PrintSheet");
      scan(path, (line) =>
        /import\s+.*\.css["']/u.test(line) ? "print pages must use shared print styles" : undefined,
      );
    }
  }
  for (const child of modules.filter((item) => item.lineOf)) {
    const webDir = join(appRoot, "web/src/modules", child.slug);
    if (existsSync(webDir)) add(webDir, 0, "line module cannot have its own web pages");
    const permission = new RegExp('["\x27]' + child.slug + "\\.[a-z][a-z0-9-]*", "u");
    const route = new RegExp('["\x27]/(?:api/)?' + child.slug + '(?:/|["\x27])', "u");
    for (const path of [...webFiles, ...apiFiles])
      scan(path, (line) => {
        if (permission.test(line)) return "line module cannot have its own permissions";
        if (route.test(line)) return "line module cannot have its own menu or routes";
        if (
          path === join(appRoot, "web/src/generated/routes.tsx") &&
          new RegExp('\\bslug\\s*:\\s*["\x27]' + child.slug + '["\x27]', "u").test(line)
        )
          return "line module cannot have its own menu or routes";
        return undefined;
      });
  }
  const mainFile = join(appRoot, "web/src/main.tsx");
  if (existsSync(mainFile) && !readFileSync(mainFile, "utf8").includes("<UnsavedChangesGuard"))
    warnings.push({
      file: rel(mainFile),
      line: 0,
      rule: "forms have no bottom Save and no question before leaving; mount UnsavedChangesGuard around App (docs/04-standards/forms.md)",
    });
  for (const path of webFiles) {
    const source = readFileSync(path, "utf8");
    if (
      /<(Tabs|NavTabs|AnimatedTabs|FormAnimatedTabs)\b[^>]*>(?:(?!<\/\1\s*>)[\s\S])*?<UpsertForm\b/u.test(
        source,
      )
    )
      add(path, 0, "use UpsertForm tabs instead of wrapping the form in tabs");
    scan(path, (line) => {
      if (/<(?:UpsertFormLines|UpsertFormTicks)\b/u.test(line))
        return "use the configured UpsertForm lines or ticks field";
      if (/\btype\s*:\s*["'](?:lines|ticks)["']/u.test(line)) {
        const owner = modules.find(
          (item) =>
            !item.lineOf && path === join(appRoot, "web/src/modules", item.slug, "form.page.tsx"),
        );
        if (
          !owner ||
          !(owner.fields ?? []).some((field) => field.type === "lines" || field.type === "ticks")
        )
          return "hand-written lines or ticks editor — use cx fields";
      }
      return undefined;
    });
  }

  // 1. Only modules made by cx: every module folder must be in cx.app.json.
  for (const base of ["api/src/modules", "web/src/modules", "shared"]) {
    const dir = join(appRoot, base);
    if (!existsSync(dir)) continue;
    const expectedPaths = new Set(
      modules.map((item) => join(item.group ?? "", item.slug).replaceAll("\\", "/")),
    );
    const walk = (current: string, relativePath = "") => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === "node_modules") continue;
        const next = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        if (expectedPaths.has(next)) continue;
        if (modules.some((item) => `${item.group ?? ""}/`.startsWith(`${next}/`))) {
          walk(join(current, entry.name), next);
          continue;
        }
        add(join(current, entry.name), 0, "module not made by cx — use: pnpm cx make module");
      }
    };
    walk(dir);
  }

  for (const module of modules) {
    const m = module.slug;
    const modulePath = module.group ? join(module.group, m) : m;
    const apiDir = join(appRoot, "api/src/modules", modulePath);
    const contract = join(appRoot, "shared", modulePath, `${m}.contract.ts`);
    const later = (module.migrations ?? []).map((name) => join(apiDir, "migrations", `${name}.ts`));

    // 2. Same files in every module, nothing else.
    const expected = [
      contract,
      ...MODULE_FILES.map((part) => join(apiDir, `${m}.${part}.ts`)),
      ...(module.referenceData ? [join(apiDir, `${m}.reference.ts`)] : []),
      ...(module.routes ? [join(apiDir, `${m}.routes.ts`)] : []),
      ...(module.repository ? [join(apiDir, `${m}.repository.ts`)] : []),
      ...later,
      ...(module.lineOf ? [] : ["api.ts", "list.page.tsx", "form.page.tsx"]).map((name) =>
        join(appRoot, "web/src/modules", modulePath, name),
      ),
    ];
    if (module.lineOf) {
      const parent = bySlug.get(module.lineOf);
      if (!parent || parent === module)
        add(configPath, 0, `line module ${m} must have an existing, different parent`);
      else if (!(parent.fields ?? []).some((field) => field.type === "lines" && field.sample === m))
        add(configPath, 0, `line module ${m} is not referenced by a lines field on ${parent.slug}`);
      if (module.routes || module.desk)
        add(configPath, 0, `line module ${m} cannot have its own routes or desk`);
      const visited = new Set([m]);
      let ancestor = parent;
      while (ancestor?.lineOf) {
        if (visited.has(ancestor.slug)) {
          add(configPath, 0, `line module ${m} has a parent cycle`);
          break;
        }
        visited.add(ancestor.slug);
        ancestor = bySlug.get(ancestor.lineOf);
      }
    }
    for (const field of module.fields ?? []) {
      if (field.type === "lines") {
        const child = field.sample ? bySlug.get(field.sample) : undefined;
        if (!child || child.lineOf !== m)
          add(configPath, 0, `${m}.${field.name}: lines must refer to a module with lineOf ${m}`);
      }
      if (field.type === "ticks") {
        const target = field.ref ? bySlug.get(field.ref) : undefined;
        if (!target || target.lineOf || target === module)
          add(configPath, 0, `${m}.${field.name}: ticks must refer to another standalone module`);
      }
      if (field.type === "ref") {
        const target = field.ref ? bySlug.get(field.ref) : undefined;
        if (!target || target.lineOf || target === module)
          add(configPath, 0, `${m}.${field.name}: ref must refer to another standalone module`);
      }
    }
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

    const contractText = existsSync(contract) ? readFileSync(contract, "utf8") : "";
    const validTicks = new Set<string>();
    let checkedContract = contractText;
    for (const field of module.fields ?? []) {
      if (field.type !== "ticks") continue;
      checkedContract = checkedContract.replace(tickExpressionPattern(module, field), (match) => {
        validTicks.add(field.name);
        return match.replace(/[^\r\n]/gu, " ");
      });
    }
    const checkedLines = checkedContract.split(/\r?\n/u);
    // 3. Contract: fields only through field.*; never the common fields.
    scan(contract, (line, index) => {
      const tickSchema =
        (module.fields ?? []).some((field) => field.type === "ticks") &&
        /^\s*export const \w+Schema = z\.object\(\{ code: field\.text\("Code"\) \}\);\s*$/u.test(
          line,
        );
      if (
        !tickSchema &&
        /\bz\.(?!input\b|output\b|infer\b)[A-Za-z]+\(/u.test(checkedLines[index] ?? "")
      )
        return "contract rule written by hand — use field.*";
      if (new RegExp(`^\\s*(${COMMON.join("|")})\\s*:`, "u").test(line))
        return "common field in contract — it is added for you";
      return undefined;
    });

    const migrationText = existsSync(join(apiDir, `${m}.migration.ts`))
      ? readFileSync(join(apiDir, `${m}.migration.ts`), "utf8")
      : "";
    const moduleText = existsSync(join(apiDir, `${m}.module.ts`))
      ? readFileSync(join(apiDir, `${m}.module.ts`), "utf8")
      : "";
    if (/\bfirmScoped\s*:\s*true\b/u.test(moduleText)) {
      const migrationsFile = join(appRoot, "api/src/migrations.ts");
      const migrationsText = existsSync(migrationsFile) ? readFileSync(migrationsFile, "utf8") : "";
      if (!/firmScopeMigrations\s*\(\s*appModules\s*\)/u.test(migrationsText))
        add(migrationsFile, 0, "firm-scoped modules must include firmScopeMigrations(appModules)");
      if (/\b(?:routes|repository)\s*:/u.test(moduleText))
        add(
          join(apiDir, `${m}.module.ts`),
          0,
          "firm-scoped modules cannot bypass the shared routes or repository",
        );
      for (const path of [
        join(apiDir, `${m}.service.ts`),
        join(apiDir, `${m}.routes.ts`),
        join(apiDir, `${m}.repository.ts`),
      ]) {
        scan(path, (line) =>
          /\b(?:selectFrom|insertInto|updateTable|deleteFrom)\s*\(|\bthis\.(?:db|repo)\b/u.test(
            line,
          )
            ? "firm-scoped module query bypasses the shared scoped repository"
            : undefined,
        );
      }
    }
    if (module.lineOf && moduleText) {
      if (
        !moduleText.includes('lineOf: "' + module.lineOf + '"') &&
        !moduleText.includes("lineOf: '" + module.lineOf + "'")
      )
        add(join(apiDir, `${m}.module.ts`), 0, "line module must declare its parent with lineOf");
      scan(join(apiDir, `${m}.module.ts`), (line) =>
        /\b(?:defaults|routes|permissions)\s*:/u.test(line)
          ? "line module cannot define its own permissions or routes"
          : undefined,
      );
    }
    if (module.referenceData && moduleText) {
      const referenceName = `${camel(m)}Reference`;
      const referenceImport = `import { ${referenceName} } from "./${m}.reference.ts";`;
      if (!moduleText.includes(referenceImport))
        add(
          join(apiDir, `${m}.module.ts`),
          0,
          "reference-data module must import its declared reference file",
        );
      if (!moduleText.includes(`referenceData: [${referenceName}]`))
        add(
          join(apiDir, `${m}.module.ts`),
          0,
          "reference-data module must register its declared reference set",
        );
    }
    for (const field of module.fields ?? []) {
      if (field.type === "bool") {
        if (!contractText.includes(field.name + ": field.boolean()"))
          add(contract, 0, "yes/no field " + field.name + " must use field.boolean()");
        if (!migrationText.includes("column.boolean(" + JSON.stringify(field.name) + ")"))
          add(
            join(apiDir, `${m}.migration.ts`),
            0,
            "yes/no field " + field.name + " must use column.boolean()",
          );
      }
      if (field.type === "ticks" && !validTicks.has(field.name))
        add(
          contract,
          0,
          "ticks field " + field.name + " must use the generated field.lines() validation",
        );
      if (field.type === "ref") {
        const contractLine = contractText
          .split(/\r?\n/u)
          .find((text) => text.trimStart().startsWith(field.name + ":"));
        if (!contractLine?.includes("field.reference("))
          add(contract, 0, `ref field ${field.name} must use field.reference()`);
        if (!migrationText.includes(`column.reference(${JSON.stringify(field.name)},`))
          add(
            join(apiDir, `${m}.migration.ts`),
            0,
            `ref field ${field.name} must use column.reference()`,
          );
      }
      if (field.type === "lines") {
        const line = contractText
          .split(/\r?\n/u)
          .find((text) => text.trimStart().startsWith(field.name + ":"));
        if (!line?.includes("field.lines("))
          add(contract, 0, field.type + " field " + field.name + " must use field.lines()");
      }
      if (
        field.optional &&
        !new RegExp(`\\b${field.name}:\\s*field\\.optional\\(`, "u").test(contractText)
      )
        add(contract, 0, `optional field ${field.name} must use field.optional(...)`);
      if (
        field.type !== "code" &&
        field.unique &&
        !new RegExp(`column\\.[a-zA-Z]+\\([\\s\\S]*?${field.name}[\\s\\S]*?true\\)`, "u").test(
          migrationText,
        )
      )
        add(
          join(apiDir, `${m}.migration.ts`),
          0,
          `unique field ${field.name} must use a unique column helper`,
        );
      if (field.type === "code") {
        if (!contractText.includes(`${field.name}: field.code()`))
          add(contract, 0, `generated code field ${field.name} must use field.code()`);
        if (!migrationText.includes(`column.code("${field.name}"`))
          add(
            join(apiDir, `${m}.migration.ts`),
            0,
            `generated code field ${field.name} must use column.code()`,
          );
        if (!moduleText.includes(`autoCode("${field.name}"`))
          add(
            join(apiDir, `${m}.module.ts`),
            0,
            `generated code field ${field.name} must use autoCode()`,
          );
      }
    }

    if (!module.lineOf) {
      const form = join(appRoot, "web/src/modules", modulePath, "form.page.tsx");
      if (existsSync(form)) {
        const formText = readFileSync(form, "utf8");
        const visit = (item: Module, seen: Set<string>) => {
          if (seen.has(item.slug)) return;
          seen.add(item.slug);
          for (const field of item.fields ?? []) {
            if (!["lines", "ticks", "image", "images", "file", "ref"].includes(field.type))
              continue;
            const configured = new RegExp(
              '\\bname\\s*:\\s*["\x27]' +
                field.name +
                '["\x27][^{}]*\\btype\\s*:\\s*["\x27]' +
                (field.type === "ref" ? "autocomplete" : field.type) +
                '["\x27]',
              "u",
            ).test(formText);
            if (!configured)
              add(
                form,
                0,
                field.type + " field " + field.name + " must use the configured UpsertForm field",
              );
            if (
              field.type === "ref" &&
              (!formText.includes("searchReference(") || !formText.includes("?ids="))
            )
              add(
                form,
                0,
                `ref lookup page is outdated; rerun cx make module ${appSlug} ${m} with --force`,
              );
            const input = new RegExp(
              '<(?:input|select|textarea)\\b[^>]*\\bname\\s*=\\s*["\x27]' + field.name + '["\x27]',
              "u",
            ).exec(formText);
            if (input)
              add(
                form,
                formText.slice(0, input.index).split("\n").length,
                "hand-written lines or ticks editor — use cx fields",
              );
            const child =
              field.type === "lines" && field.sample ? bySlug.get(field.sample) : undefined;
            if (child) visit(child, seen);
          }
        };
        visit(module, new Set());
      }
      if ((module.fields ?? []).some((field) => field.type === "ref")) {
        const list = join(appRoot, "web/src/modules", modulePath, "list.page.tsx");
        if (existsSync(list)) {
          const listText = readFileSync(list, "utf8");
          if (
            !listText.includes("?ids=") ||
            !listText.includes("Not found") ||
            !listText.includes("No access")
          )
            add(
              list,
              0,
              `ref list page is outdated; rerun cx make module ${appSlug} ${m} with --force`,
            );
        }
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
    const webDir = join(appRoot, "web/src/modules", modulePath);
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
  for (const path of apiFiles.filter(
    (file) =>
      /(?:\.migration|\.seed)\.ts$/u.test(file) || /[\\/]migrations[\\/].+\.ts$/u.test(file),
  )) {
    const content = readFileSync(path, "utf8");
    const declarations = migrationDeclarations(path, content);
    if (!hasWatchedMigrations(declarations))
      warnings.push({
        file: rel(path),
        line: 0,
        rule: "migration source is not watched; run pnpm cx migrate:watch <app>",
      });
    for (const { name, object } of declarations) {
      const draft = object.properties.find(
        (property) =>
          ts.isPropertyAssignment(property) &&
          ts.isIdentifier(property.name) &&
          property.name.text === "draft" &&
          property.initializer.kind === ts.SyntaxKind.TrueKeyword,
      );
      if (draft) add(path, 0, `unfinished draft migration ${name} — finish it and remove draft`);
    }
  }
  for (const item of warnings) console.log(`WARN     ${item.file}  ${item.rule}`);
  for (const item of issues)
    console.log(`FAIL     ${item.file}${item.line ? `:${item.line}` : ""}  ${item.rule}`);
  console.log(
    `${appSlug}: ${modules.length} module(s), ${issues.length} problem(s), ${warnings.length} warning(s)${allowed.length ? `, ${allowed.length} allowed by cx-allow` : ""}.`,
  );
  return issues.length;
}

function migrationDeclarations(path: string, content: string) {
  const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declarations: Array<{ name: string; object: ts.ObjectLiteralExpression }> = [];
  for (const statement of file.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.type &&
        ts.isTypeReferenceNode(declaration.type) &&
        ts.isIdentifier(declaration.type.typeName) &&
        declaration.type.typeName.text === "Migration" &&
        declaration.initializer &&
        ts.isObjectLiteralExpression(declaration.initializer)
      )
        declarations.push({ name: declaration.name.text, object: declaration.initializer });
    }
  }
  return declarations;
}

function hasWatchedMigrations(declarations: ReturnType<typeof migrationDeclarations>): boolean {
  return (
    declarations.length > 0 &&
    declarations.every(({ name, object }) =>
      object.properties.some((property) => {
        if (
          !ts.isPropertyAssignment(property) ||
          !(ts.isIdentifier(property.name) && property.name.text === "source") ||
          !ts.isBinaryExpression(property.initializer) ||
          property.initializer.operatorToken.kind !== ts.SyntaxKind.PlusToken ||
          !ts.isStringLiteral(property.initializer.right)
        )
          return false;
        const left = property.initializer.left;
        return (
          ts.isPropertyAccessExpression(left) &&
          ts.isMetaProperty(left.expression) &&
          left.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
          left.name.text === "url" &&
          property.initializer.right.text === `#${name}`
        );
      }),
    )
  );
}

function hash(content: string) {
  return createHash("sha256").update(content.replaceAll("\r\n", "\n")).digest("hex");
}
