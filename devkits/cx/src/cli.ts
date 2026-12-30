import { join } from "node:path";
import { uiRegistry } from "../../../packages/ui/src/registry.ts";
import { runUiFind } from "../commands/ui-find.mjs";
import { checkApp } from "./check.ts";
import { root } from "./core/paths.ts";
import { fail, slug } from "./core/text.ts";
import { MODULE_STUBS } from "./core/types.ts";
import { isDbCommand, listCompareLeftovers, runDbCommand } from "./db-commands.ts";
import { makeApp } from "./make-app.ts";
import { makeMigration } from "./make-migration.ts";
import { makeModule } from "./make-module.ts";
import { makePage } from "./make-page.ts";
import { measureApp } from "./measure.ts";
import { publishStubs } from "./stubs.ts";
import { qcExitCode, runQc } from "./qc.ts";

function parseOptions(args: string[]) {
  const options: {
    dryRun: boolean;
    force: boolean;
    port: number;
    logo?: string;
    prefix?: string;
    table?: string;
    desk?: string;
    routes?: boolean;
    repository?: boolean;
    lineOf?: string;
    tabs?: string;
    columns?: 1 | 2;
    group?: string;
    reservedDefault?: boolean;
    referenceData?: boolean;
    unique: string[];
  } = {
    dryRun: false,
    force: false,
    port: 5173,
    unique: [],
  };
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--port") {
      const value = Number(args[++index]);
      if (!Number.isInteger(value)) fail("--port requires an integer.");
      options.port = value;
    } else if (arg.startsWith("--port=")) options.port = Number(arg.slice(7));
    else if (arg === "--tabs") {
      if (!args[index + 1] || args[index + 1].startsWith("--")) fail("--tabs requires a layout.");
      options.tabs = args[++index];
    } else if (arg === "--columns") {
      const columns = args[++index];
      if (columns !== "1" && columns !== "2") fail("--columns must be 1 or 2.");
      options.columns = columns === "1" ? 1 : 2;
    } else if (arg === "--logo") options.logo = args[++index];
    else if (arg === "--prefix") options.prefix = args[++index] ?? "";
    else if (arg.startsWith("--prefix=")) options.prefix = arg.slice(9);
    else if (arg === "--table") options.table = args[++index];
    else if (arg === "--desk") options.desk = args[++index];
    else if (arg === "--group") options.group = args[++index];
    else if (arg === "--reserved-default") options.reservedDefault = true;
    else if (arg === "--reference-data") options.referenceData = true;
    else if (arg === "--line-of") {
      if (!args[index + 1] || args[index + 1].startsWith("--"))
        fail("--line-of requires a parent module.");
      options.lineOf = slug(args[++index]);
    } else if (arg === "--routes") options.routes = true;
    else if (arg === "--repository") options.repository = true;
    else if (arg === "--unique") {
      if (!args[index + 1] || args[index + 1].startsWith("--"))
        fail("--unique requires field+field.");
      options.unique.push(args[++index]!);
    } else if (arg === "--fields") index += 1;
    else if (arg.startsWith("--logo=")) options.logo = arg.slice(7);
    else positional.push(arg);
  }
  return { options, positional };
}

async function run() {
  const { options, positional } = parseOptions(process.argv.slice(2));
  if (positional[0] === "ui" && positional[1] === "find") {
    return runUiFind(positional.slice(2).join(" "));
  }
  if (positional[0] === "ui" && positional[1] === "catalog") {
    console.log(`Catalog: ${join(root, "packages/ui/assist/catalog.json")}`);
    return;
  }
  if (positional[0] === "list") {
    if (options.dryRun) console.log("dry run: no files to write");
    console.log("Blocks available from @codexsun/ui/web:");
    for (const item of uiRegistry)
      console.log(`${item.id}  ${item.group}  ${item.name}  ${item.importPath}`);
    return;
  }
  if (positional[0] === "stub" && positional[1] === "publish" && positional[2])
    return publishStubs(positional[2]);
  if (positional[0] === "stub" && positional[1] === "list") {
    for (const [name, out] of MODULE_STUBS)
      console.log(`module/${name}.stub  ->  apps/<app>/${out.replaceAll("<m>", "<module>")}`);
    console.log("module/registry.stub  ->  apps/<app>/api/src/modules/index.ts");
    return;
  }
  if (positional[0] === "db:compare" && positional[1] === "--list-leftovers") {
    return listCompareLeftovers();
  }
  if (isDbCommand(positional[0]) && positional[1]) {
    // Everything after the app name goes to the app (rollback --step 2, db:prefix tl, --force).
    const args = process.argv.slice(2);
    return runDbCommand(
      positional[0] as string,
      positional[1],
      args.slice(args.indexOf(positional[1]) + 1),
    );
  }
  if (positional[0] === "check" && positional[1]) {
    if (checkApp(root, slug(positional[1]))) process.exitCode = 1;
    return;
  }
  if (positional[0] === "qc" && positional[1]) {
    const args = process.argv.slice(2);
    const rawUrlAt = args.indexOf("--url");
    const url = rawUrlAt >= 0 ? args[rawUrlAt + 1] : undefined;
    const onlyAt = args.indexOf("--only");
    const only = onlyAt >= 0 ? args[onlyAt + 1] : undefined;
    if (onlyAt >= 0 && (!only || !["QC01", "QC02", "QC03", "QC04", "QC05", "QC06", "QC09", "QC10", "QC11"].includes(only)))
      fail("--only must name one QC check, such as QC03.");
    const report = await runQc(root, slug(positional[1]), url, only as Parameters<typeof runQc>[3]);
    process.exitCode = qcExitCode(report.checks);
    return;
  }
  if (positional[0] === "measure" && positional[1]) {
    const args = positional.slice(2);
    const option = (name: string) => {
      const index = args.indexOf(name);
      return index >= 0 ? args[index + 1] : undefined;
    };
    const url = option("--url");
    if (!url) fail("cx measure requires --url <origin>.");
    const widths = (option("--widths") ?? "1366,1920,820,375").split(",").map(Number);
    if (widths.some((width) => !Number.isInteger(width) || width < 320))
      fail("--widths must be comma-separated viewport widths of at least 320px.");
    return measureApp(root, slug(positional[1]), url, widths, option("--storage-state"));
  }
  if (positional[0] !== "make")
    fail(
      'Usage: pnpm cx make app <name> [--port N] [--prefix xx|none] [--logo <designer folder>] | make module <app> <entity> --fields "name:text" [--group common/location] [--reserved-default] [--desk user|admin|sa] [--table <t>] [--routes] [--repository] | make page <app> <entity> --fields "name:text" | make migration <app> <module> <name> | migrate[:status|:rollback [--step N]|:fresh] <app> | db:prefix <app> <xx|none> | db:compare <app> [--list-leftovers] | db:compare --list-leftovers | check <app> | qc <app> [--url http://127.0.0.1:<port>] [--only QC03] | measure <app> --url <origin> [--storage-state <file>] [--widths 1366,1920,820,375] | pnpm cx list',
    );
  if (positional[1] === "app" && positional[2]) return makeApp(positional[2], options);
  if (positional[1] === "migration" && positional[2] && positional[3] && positional[4])
    return makeMigration(positional[2], positional[3], positional[4], options);
  if (positional[1] === "module" && positional[2] && positional[3]) {
    const args = process.argv.slice(2);
    const fieldsIndex = args.indexOf("--fields");
    if (fieldsIndex < 0 || !args[fieldsIndex + 1])
      fail('make module requires --fields "name:text,email:email".');
    return makeModule(positional[2], positional[3], args[fieldsIndex + 1], options);
  }
  if (positional[1] === "page" && positional[2] && positional[3]) {
    const args = process.argv.slice(2);
    const fieldsIndex = args.indexOf("--fields");
    if (fieldsIndex < 0 || !args[fieldsIndex + 1])
      fail('make page requires --fields "name:text,email:email".');
    return makePage(positional[2], positional[3], args[fieldsIndex + 1], options);
  }
  fail(
    'Usage: pnpm cx make app <name> [--port N] [--prefix xx|none] [--logo <designer folder>] | make module <app> <entity> --fields "name:text" | make page <app> <entity> --fields "name:text" | make migration <app> <module> <name> | migrate[:status|:rollback [--step N]|:fresh] <app> | db:prefix <app> <xx|none> | db:compare <app> [--list-leftovers] | db:compare --list-leftovers | check <app> | qc <app> [--url http://127.0.0.1:<port>] [--only QC03] | measure <app> --url <origin> [--storage-state <file>] [--widths 1366,1920,820,375] | pnpm cx list',
  );
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
