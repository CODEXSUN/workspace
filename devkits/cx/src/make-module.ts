import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stub, writePlan } from "./core/files.ts";
import { root } from "./core/paths.ts";
import { camel, fail, pascal, slug, snake, title } from "./core/text.ts";
import {
  type AppConfig,
  DESKS,
  type DeskKey,
  type EntityConfig,
  MODULE_STUBS,
} from "./core/types.ts";
import { fieldConfig, moduleField, parseFields } from "./fields.ts";
import { webRoutes } from "./make-page.ts";

/** cx make module <app> <m>: a real module (contract, API, table, list, form) and the module registry. */

/**
 * The module registry (api/src/modules/index.ts), owned by cx. Migration names never change once given:
 * each module keeps its number (order) for life, so removing or adding a module never re-runs anything.
 */
export async function moduleRegistry(appRoot: string, appSlug: string, config: AppConfig) {
  const modules = config.entities.filter((item) => item.kind === "module");
  const taken = new Set(modules.map((item) => item.order).filter(Boolean));
  for (const [index, item] of modules.entries()) {
    if (item.order) continue;
    let order = 101 + index;
    while (taken.has(order)) order += 1;
    item.order = order;
    taken.add(order);
  }
  const key = (item: EntityConfig) => `${item.order}_${snake(appSlug)}_${snake(item.slug)}`;
  const later = (item: EntityConfig) =>
    (item.migrations ?? []).map((name) => ({
      name,
      alias: `${camel(item.slug)}Migration${name.slice(0, 3)}`,
    }));
  return stub(appRoot, "module", "registry", {
    MODULE_IMPORTS: modules
      .map((item) =>
        [
          `import { ${camel(item.slug)}Migration } from "./${item.slug}/${item.slug}.migration.ts";`,
          ...later(item).map(
            ({ name, alias }) =>
              `import { migration as ${alias} } from "./${item.slug}/migrations/${name}.ts";`,
          ),
          `import { ${camel(item.slug)}Module } from "./${item.slug}/${item.slug}.module.ts";`,
          `import { ${camel(item.slug)}Seed } from "./${item.slug}/${item.slug}.seed.ts";`,
        ].join("\n"),
      )
      .join("\n"),
    MODULE_SEEDS: modules
      .map(
        (item) =>
          `  "${800 + Number(item.order)}_seed_${snake(appSlug)}_${snake(item.slug)}": ${camel(item.slug)}Seed,`,
      )
      .join("\n"),
    MODULE_MIGRATIONS: modules
      .flatMap((item) => [
        `  "${key(item)}": ${camel(item.slug)}Migration,`,
        ...later(item).map(({ name, alias }) => `  "${key(item)}_${name}": ${alias},`),
      ])
      .join("\n"),
    MODULE_LIST: modules.map((item) => `  ${camel(item.slug)}Module,`).join("\n"),
  });
}

export async function makeModule(
  appName: string,
  entityName: string,
  fieldsArg: string,
  options: {
    dryRun: boolean;
    force: boolean;
    table?: string;
    desk?: string;
    routes?: boolean;
    repository?: boolean;
  },
) {
  const appSlug = slug(appName);
  const entitySlug = slug(entityName);
  const appRoot = join(root, "apps", appSlug);
  const configPath = join(appRoot, "cx.app.json");
  if (!existsSync(configPath))
    fail(`App ${appSlug} does not exist. Run "pnpm cx make app ${appSlug}" first.`);
  const config = JSON.parse(await readFile(configPath, "utf8")) as AppConfig & {
    generatedBy?: string;
  };
  const fields = parseFields(fieldsArg);
  const desk = (options.desk === "app" ? "user" : (options.desk ?? "user")) as DeskKey;
  if (!DESKS.includes(desk)) fail("--desk must be user, admin or sa.");
  if (options.table && !/^[a-z][a-z0-9_]*$/u.test(options.table))
    fail("--table must be snake_case.");
  const secrets = fields.filter((field) => field.type === "password");
  if (secrets.length > 1) fail("Only one password field per module.");
  const common = fields.filter((field) =>
    [
      "id",
      "uuid",
      "is_active",
      "created_by",
      "updated_by",
      "created_at",
      "updated_at",
      "deleted_at",
    ].includes(field.name),
  );
  if (common.length)
    fail(
      `${common.map((field) => field.name).join(", ")}: common fields are added by the standard; leave them out of --fields.`,
    );
  const singular = entitySlug.endsWith("ies")
    ? `${entitySlug.slice(0, -3)}y`
    : entitySlug.endsWith("s")
      ? entitySlug.slice(0, -1)
      : entitySlug;
  const entity: EntityConfig = {
    slug: entitySlug,
    label: title(entitySlug),
    singular: title(singular),
    fields,
    kind: "module",
    ...(options.table ? { table: options.table } : {}),
    ...(desk !== "user" ? { desk } : {}),
  };
  const prior = config.entities.findIndex((item) => item.slug === entitySlug);
  const withRoutes = Boolean(options.routes || config.entities[prior]?.routes);
  if (withRoutes) entity.routes = true;
  const withRepository = Boolean(options.repository || config.entities[prior]?.repository);
  if (withRepository) entity.repository = true;
  if (prior >= 0) config.entities[prior] = entity;
  else config.entities.push(entity);
  config.generatedBy = "cx";

  const mapped = fields.map((field) => ({ field, ...moduleField(field, singular) }));
  const lists = mapped.flatMap((m) => ("options" in m && m.options ? [m.options] : []));
  const listNames = lists.map((list) => list.name);
  const textish = fields
    .filter((field) => ["text", "email", "phone", "tel", "code"].includes(field.type))
    .map((field) => JSON.stringify(field.name));
  const behaviourImports = [
    ...(secrets.length ? ["hashesPassword"] : []),
    ...(fields.some((field) => field.type === "code") ? ["autoCode"] : []),
  ];
  const values: Record<string, string> = {
    APP_SLUG: appSlug,
    ENTITY_SLUG: entitySlug,
    ENTITY_LABEL: entity.label,
    ENTITY_LOWER: entity.label.toLowerCase(),
    SINGULAR_LABEL: entity.singular,
    SINGULAR_LOWER: entity.singular.toLowerCase(),
    MODEL_NAME: pascal(singular),
    COMPONENT_NAME: pascal(entitySlug),
    CAMEL: camel(entitySlug),
    TABLE: options.table ?? snake(entitySlug),
    DESK: desk,
    SECRET_KEYS: secrets.length
      ? secrets.map((field) => JSON.stringify(field.name)).join(" | ")
      : "never",
    BEHAVIOUR_IMPORTS: behaviourImports.length ? `, ${behaviourImports.join(", ")}` : "",
    ROUTES_IMPORT: withRoutes
      ? `\nimport { ${camel(entitySlug)}Routes } from "./${entitySlug}.routes.ts";`
      : "",
    ROUTES_OPTION: withRoutes ? `\n  routes: ${camel(entitySlug)}Routes,` : "",
    REPOSITORY_IMPORT: withRepository
      ? `\nimport { ${pascal(entitySlug)}Repository } from "./${entitySlug}.repository.ts";`
      : "",
    REPOSITORY_OPTION: withRepository ? `\n  repository: ${pascal(entitySlug)}Repository,` : "",
    BEHAVIOURS: [
      ...secrets.map((field) => `hashesPassword(${JSON.stringify(field.name)}, ${!field.optional})`),
      ...fields.filter((field) => field.type === "code").map((field) => `autoCode(${JSON.stringify(field.name)}, ${JSON.stringify(field.prefix)}, ${Boolean(field.yearly)}, ${field.codePattern ? JSON.stringify(field.codePattern) : "undefined"}, ${field.start ?? 1})`),
    ].join(", "),
    SCHEMA_FIELDS: mapped.map((m) => `  ${m.field.name}: ${m.zod},`).join("\n"),
    OPTION_LISTS: lists.length
      ? `\n${lists.map((list) => `export const ${list.name} = [${list.values.map((v) => JSON.stringify(v)).join(", ")}] as const;`).join("\n")}\n`
      : "",
    MIGRATION_IMPORTS: listNames.length
      ? `\nimport { ${listNames.join(", ")} } from "@${appSlug}/shared/${entitySlug}";`
      : "",
    FORM_IMPORTS: listNames.length ? `, ${listNames.join(", ")}` : "",
    TO_OPTIONS_IMPORT: listNames.length ? `import { toOptions } from "@codexsun/contracts";\n` : "",
    SEARCHABLE: textish.join(", "),
    SAMPLE_INPUT: `{ ${mapped.map((m) => `${m.field.name}: ${m.sample(1)}`).join(", ")} }`,
    SEED_ROWS: [1, 2, 3]
      .map((i) => `  { ${mapped.map((m) => `${m.field.name}: ${m.sample(i)}`).join(", ")} },`)
      .join("\n"),
    COLUMN_SPECS: mapped.map((m) => `    ${m.column},`).join("\n"),
    LIST_COLUMNS: fields
      .filter((field) => field.type !== "password")
      .map(
        (field) =>
          `  { id: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, value: (record) => String(record.${field.name} ?? ""),${field.name === "status" ? ' render: (record) => <span className="inline-flex rounded-full border px-2 py-0.5 text-xs capitalize">{record.status}</span>,' : ""} },`,
      )
      .concat(
        `  { id: "is_active", label: "Active", value: (record) => (record.is_active ? "Yes" : "No") },`,
      )
      .join("\n"),
    FORM_FIELDS: fields
      .map((field) => {
        const config =
          field.type === "select"
            ? `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "select", required: ${!field.optional}, options: toOptions(${camel(singular)}${pascal(field.name)}Options) },`
            : fieldConfig(field);
        return field.type === "textarea" || (field.type === "password" && !field.optional)
          ? config.replace("required: true", "required: false")
          : config;
      })
      .concat(`{ name: "is_active", label: "Active", type: "switch" },`)
      .join("\n"),
    INITIAL_VALUES: mapped
      .map((m) => `  ${JSON.stringify(m.field.name)}: ${m.initial},`)
      .concat("  is_active: true,")
      .join("\n"),
  };
  const plan = new Map<string, string>();
  for (const [name, out] of MODULE_STUBS) {
    // A module on an existing table (e.g. cx_users) owns an "extend" migration: it adds only missing columns.
    const source = name === "migration" && options.table ? "migration-extend" : name;
    plan.set(
      join(appRoot, out.replaceAll("<m>", entitySlug)),
      await stub(appRoot, "module", source, values),
    );
  }
  // Extra routes: made once, then the file is yours (never replaced).
  const routesFile = join(appRoot, "api/src/modules", entitySlug, `${entitySlug}.routes.ts`);
  if (withRoutes && !existsSync(routesFile))
    plan.set(routesFile, await stub(appRoot, "module", "routes", values));
  const repositoryFile = join(
    appRoot,
    "api/src/modules",
    entitySlug,
    `${entitySlug}.repository.ts`,
  );
  if (withRepository && !existsSync(repositoryFile))
    plan.set(repositoryFile, await stub(appRoot, "module", "repository", values));
  plan.set(
    join(appRoot, "api/src/modules/index.ts"),
    await moduleRegistry(appRoot, appSlug, config),
  );
  plan.set(join(appRoot, "web/src/generated/routes.tsx"), await webRoutes(config));
  plan.set(configPath, `${JSON.stringify(config, null, 2)}\n`);
  await writePlan(plan, options.dryRun, options.force, join(appRoot, ".cx/generated.json"));
  if (!options.dryRun)
    console.log(
      `module ${entitySlug}: table ${values.TABLE}${options.table ? " (existing)" : ""}, API /api/${entitySlug} (permissions ${entitySlug}.view …), contract @${appSlug}/shared/${entitySlug}, menu in the ${desk} desk. Restart the server.`,
    );
}
