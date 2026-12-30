import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stub, writePlan } from "./core/files.ts";
import { root } from "./core/paths.ts";
import { assertListGenerationCompatible } from "./list-generation-compat.ts";
import { camel, fail, pascal, slug, snake, title } from "./core/text.ts";
import {
  type AppConfig,
  DESKS,
  type DeskKey,
  type EntityConfig,
  type Field,
  MODULE_STUBS,
} from "./core/types.ts";
import { fieldConfig, parseFields } from "./fields.ts";
import { parseFormTabs } from "./form-options.ts";
import { webRoutes } from "./make-page.ts";
import {
  fieldRule,
  formParts,
  lineParts,
  publicHelpers,
  publicService,
  responseTree,
  singularName,
} from "./module-lines.ts";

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
    REFERENCE_REGISTRY_IMPORT: modules.some((item) =>
      item.fields.some((field) => field.type === "ref"),
    )
      ? '\nimport { connectModuleReferences } from "@codexsun/framework";'
      : "",
    REFERENCE_REGISTRY_SETUP: modules.some((item) =>
      item.fields.some((field) => field.type === "ref"),
    )
      ? "\nconnectModuleReferences(appModules);"
      : "",
    MODULE_IMPORTS: modules
      .map((item) =>
        [
          `import { ${camel(item.slug)}Migration } from "./${item.group ? `${item.group}/` : ""}${item.slug}/${item.slug}.migration.ts";`,
          ...later(item).map(
            ({ name, alias }) =>
              `import { migration as ${alias} } from "./${item.group ? `${item.group}/` : ""}${item.slug}/migrations/${name}.ts";`,
          ),
          ...(!item.lineOf
            ? [
                `import { ${camel(item.slug)}Module } from "./${item.group ? `${item.group}/` : ""}${item.slug}/${item.slug}.module.ts";`,
              ]
            : []),
          ...(!item.lineOf
            ? [
                `import { ${camel(item.slug)}Seed } from "./${item.group ? `${item.group}/` : ""}${item.slug}/${item.slug}.seed.ts";`,
              ]
            : []),
        ].join("\n"),
      )
      .join("\n"),
    MODULE_SEEDS: modules
      .filter((item) => !item.lineOf)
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
    MODULE_LIST: modules
      .filter((item) => !item.lineOf)
      .map((item) => `  ${camel(item.slug)}Module,`)
      .join("\n"),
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
    lineOf?: string;
    tabs?: string;
    columns?: 1 | 2;
    unique?: string[];
    group?: string;
    reservedDefault?: boolean;
    referenceData?: boolean;
  },
  parsedFields?: Field[],
) {
  const appSlug = slug(appName);
  const entitySlug = slug(entityName);
  if (options.group && !/^[a-z][a-z0-9]*(?:\/[a-z][a-z0-9]*)*$/u.test(options.group))
    fail("--group must be a lowercase path such as common/location.");
  const appRoot = join(root, "apps", appSlug);
  const configPath = join(appRoot, "cx.app.json");
  if (!existsSync(configPath))
    fail(`App ${appSlug} does not exist. Run "pnpm cx make app ${appSlug}" first.`);
  const config = JSON.parse(await readFile(configPath, "utf8")) as AppConfig & {
    generatedBy?: string;
  };
  await assertListGenerationCompatible(appRoot, appSlug, "module");
  const fields = parsedFields ?? parseFields(fieldsArg);
  const compositeUnique = (options.unique ?? []).map((value) =>
    value.split("+").map((name) => name.trim()),
  );
  for (const names of compositeUnique) {
    if (
      names.length < 2 ||
      names.some((name) => !fields.some((field) => field.name === name)) ||
      new Set(names).size !== names.length
    )
      fail(`Invalid --unique "${names.join("+")}"; use two or more field names from this module.`);
  }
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
  const priorEntity = config.entities.find((item) => item.slug === entitySlug);
  const lineOf = options.lineOf ?? priorEntity?.lineOf;
  if (lineOf && (options.tabs || options.columns))
    fail("Line modules do not have their own form layout.");
  const formTabs =
    options.tabs === undefined
      ? priorEntity?.formTabs
      : parseFormTabs(
          options.tabs,
          fields.map((field) => field.name),
        );
  const formColumns = options.columns ?? priorEntity?.formColumns;
  if (lineOf) {
    if (options.routes || options.desk) fail("A line module cannot have routes or a desk.");
    const parent = config.entities.find((item) => item.slug === lineOf && item.kind === "module");
    if (!parent?.fields.some((f) => f.type === "lines" && f.sample === entitySlug))
      fail(`Parent ${lineOf} must declare a lines field referencing ${entitySlug} first.`);
    if (lineOf === entitySlug) fail("A module cannot be its own parent.");
  }
  const childNames = fields
    .filter((field) => field.type === "lines")
    .map((field) => field.sample ?? fail(`Missing line module for ${field.name}.`));
  if (new Set(childNames).size !== childNames.length)
    fail("Each lines field must reference a different child module.");
  for (const childName of childNames) {
    if (childName === entitySlug) fail("A module cannot be its own line.");
    const child = config.entities.find((item) => item.slug === childName);
    if (child && child.lineOf !== entitySlug)
      fail(`Line module ${childName} belongs to another module.`);
  }
  for (const field of fields.filter((f) => f.type === "ticks")) {
    const target = config.entities.find(
      (item) =>
        item.slug === field.ref &&
        item.slug !== entitySlug &&
        item.kind === "module" &&
        !item.lineOf,
    );
    if (!target) fail(`Ticks field ${field.name} requires a standalone module ${field.ref}.`);
    if (!target.fields.some((item) => item.name === "code"))
      fail(`Ticks field ${field.name} requires a code field on ${field.ref}.`);
  }
  for (const field of fields.filter((f) => f.type === "ref")) {
    const target = config.entities.find(
      (item) => item.slug === field.ref && item.kind === "module" && !item.lineOf,
    );
    if (!target) fail(`Reference field ${field.name} requires a standalone module ${field.ref}.`);
  }
  const singular = singularName(entitySlug);
  const entity: EntityConfig = {
    slug: entitySlug,
    ...(options.group
      ? { group: options.group }
      : priorEntity?.group
        ? { group: priorEntity.group }
        : {}),
    ...(options.reservedDefault || priorEntity?.reservedDefault ? { reservedDefault: true } : {}),
    ...(options.referenceData || priorEntity?.referenceData ? { referenceData: true } : {}),
    label: title(entitySlug),
    singular: title(singular),
    fields,
    kind: "module",
    ...(lineOf ? { lineOf } : {}),
    ...(formTabs ? { formTabs } : {}),
    ...(formColumns ? { formColumns } : {}),
    ...(priorEntity?.order ? { order: priorEntity.order } : {}),
    ...(priorEntity?.migrations ? { migrations: priorEntity.migrations } : {}),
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

  const table = options.table ?? priorEntity?.table ?? snake(entitySlug);
  if (priorEntity?.table && !options.table) entity.table = priorEntity.table;
  const lines = lineParts(appSlug, entity, config, table);
  const form = formParts(entity, config);
  const response = responseTree(entity, config);
  const serialize = Object.keys(response as object).length > 0;
  const mapped = fields
    .filter((field) => field.type !== "lines" && field.type !== "ticks")
    .map((field) => ({ field, ...fieldRule(field, singular) }));
  function sampleTicks(field: Field, row: number): string {
    const target = config.entities.find((item) => item.slug === field.ref);
    const code = target?.fields.find((item) => item.name === "code");
    const count = field.min ?? 0;
    const values = Array.from({ length: count }, (_, index) => {
      if (code && code.type !== "code" && target)
        return fieldRule(code, singularName(target.slug)).sample(row + index);
      if (code?.type === "code") {
        const year = new Date().getFullYear();
        const n = (code.start ?? 1) + row + index - 1;
        const prefix = code.prefix ?? "CODE";
        const value = code.codePattern
          ? code.codePattern
              .replaceAll("{prefix}", prefix)
              .replaceAll("{yyyy}", String(year))
              .replaceAll("{yy}", String(year).slice(-2))
              .replaceAll("{n}", String(n))
          : `${prefix}-${code.yearly ? `${year}-` : ""}${String(n).padStart(4, "0")}`;
        return JSON.stringify(value);
      }
      return JSON.stringify(`SAMPLE-${row + index}`);
    });
    return `[${values.join(", ")}]`;
  }
  function sampleRow(item: EntityConfig, row: number, depth: number): string {
    if (depth > 8) return "{}";
    const values = item.fields.map((field) => {
      if (field.type === "ticks") return `${field.name}: ${sampleTicks(field, row)}`;
      if (field.type === "lines") {
        const child = config.entities.find((e) => e.slug === field.sample);
        const rows = child
          ? Array.from({ length: Math.max(1, field.min ?? 0) }, (_, index) =>
              sampleRow(child, row + index, depth + 1),
            )
          : [];
        return `${field.name}: [${rows.join(", ")}]`;
      }
      return `${field.name}: ${fieldRule(field, singularName(item.slug)).sample(row)}`;
    });
    return `{ ${values.join(", ")} }`;
  }
  const allMapped = fields.map((field) => {
    if (field.type === "lines") {
      const child = config.entities.find((item) => item.slug === field.sample);
      const sample = (row: number) =>
        child
          ? `[${Array.from({ length: Math.max(1, field.min ?? 0) }, (_, index) => sampleRow(child, row + index, 0)).join(", ")}]`
          : "[]";
      return { field, zod: lines.schema(field), sample, initial: "[]" };
    }
    if (field.type === "ticks")
      return {
        field,
        zod: lines.schema(field),
        sample: (row: number) => sampleTicks(field, row),
        initial: "[]",
      };
    return { field, ...fieldRule(field, singular) };
  });
  const lists = mapped.flatMap((m) => ("options" in m && m.options ? [m.options] : []));
  const fieldLabel = (field: Field) =>
    field.type === "ref"
      ? (config.entities.find((item) => item.slug === field.ref)?.singular ?? title(field.name))
      : title(field.name);
  const listNames = lists.map((list) => list.name);
  const textish = fields
    .filter((field) => ["text", "email", "phone", "tel", "code"].includes(field.type))
    .map((field) => JSON.stringify(field.name));
  function referenceDefinitions(
    item: EntityConfig,
    prefix = "",
    seen = new Set<string>(),
  ): string[] {
    if (seen.has(item.slug)) return [];
    const next = new Set(seen).add(item.slug);
    return item.fields.flatMap((field) => {
      if (field.type === "ref") {
        const target = config.entities.find((entry) => entry.slug === field.ref)!;
        const titleField =
          target.fields.find((entry) => entry.name === "name") ??
          target.fields.find((entry) => ["text", "code", "email"].includes(entry.type));
        if (!titleField)
          fail(`Reference target ${target.slug} needs a text, code or email field for its title.`);
        const trail: Array<{ field: string; table: string; target: string; title: string }> = [];
        let ancestor = target;
        const ancestry = new Set([target.slug]);
        while (true) {
          const parentField = ancestor.fields.find((candidate) => candidate.type === "ref");
          if (!parentField?.ref) break;
          const parent = config.entities.find((entry) => entry.slug === parentField.ref);
          if (!parent || ancestry.has(parent.slug)) break;
          const parentTitle =
            parent.fields.find((entry) => entry.name === "name") ??
            parent.fields.find((entry) => ["text", "code", "email"].includes(entry.type));
          if (!parentTitle) break;
          trail.push({
            field: parentField.name,
            table: parent.table ?? parent.slug,
            target: parent.slug,
            title: parentTitle.name,
          });
          ancestry.add(parent.slug);
          ancestor = parent;
        }
        return [
          `{ field: ${JSON.stringify(prefix + field.name)}, table: ${JSON.stringify(target.table ?? target.slug)}, label: ${JSON.stringify(target.singular)}, target: ${JSON.stringify(target.slug)}, title: ${JSON.stringify(titleField.name)}${trail.length ? `, trail: ${JSON.stringify(trail)}` : ""} }`,
        ];
      }
      if (field.type === "lines") {
        const child = config.entities.find((entry) => entry.slug === field.sample);
        return child ? referenceDefinitions(child, `${prefix}${field.name}.`, next) : [];
      }
      return [];
    });
  }
  const references = referenceDefinitions(entity);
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
    TABLE: table,
    CONTRACT_IMPORTS: lines.schemaImports,
    TICK_SCHEMAS: lines.tickSchemas,
    TICK_SCHEMA_IMPORTS: lines.tickModuleSchemas.length
      ? `, ${lines.tickModuleSchemas.join(", ")}`
      : "",
    Z_IMPORT: lines.ticks.length ? 'import { z } from "zod";' : 'import type { z } from "zod";',
    MODULE_LINE_IMPORTS: [
      lines.moduleImports,
      lines.ticks.length ? 'import type { BaseRecord } from "@codexsun/contracts";' : "",
    ]
      .filter(Boolean)
      .join("\n"),
    TICK_MODULES: lines.tickModules,
    MODULE_LINES: lines.mounts ? `\n  lines: [${lines.mounts}],` : "",
    REFERENCE_IMPORT: entity.referenceData
      ? `import { ${camel(entitySlug)}Reference } from "./${entitySlug}.reference.ts";`
      : "",
    REFERENCE_OPTION: entity.referenceData
      ? `\n  referenceData: [${camel(entitySlug)}Reference],`
      : "",
    LINE_OF: lineOf ? `\n  lineOf: ${JSON.stringify(lineOf)},` : "",
    MODULE_DEFAULTS: lineOf ? "" : '\n  defaults: { user: ["view", "create", "update"] },',
    ENTITY_PATH: `${entity.group ? `${entity.group}/` : ""}${entitySlug}`,
    MODULE_RESERVED_DEFAULT:
      options.reservedDefault || priorEntity?.reservedDefault ? "  reservedDefault: true," : "",
    DEFAULT_ROW_IMPORT: "",
    DEFAULT_ROW_OPTION:
      options.reservedDefault || priorEntity?.reservedDefault
        ? `, { defaultRow: ${JSON.stringify({ uuid: "default1", ...Object.fromEntries(fields.map((field) => [field.name, field.type === "ref" ? "default1" : field.type === "number" || field.type === "decimal" ? 0 : "-"])) })} }`
        : "",
    LIST_RESERVED_DEFAULT:
      options.reservedDefault || priorEntity?.reservedDefault ? "reservedDefault" : "",
    TICK_CREATES: lines.tickCreates,
    TICK_DROPS: lines.tickDrops,
    MIGRATION_COLUMNS: [
      ...(lines.parentTable
        ? [`    column.parent("parent", ${JSON.stringify(lines.parentTable)}),`]
        : []),
      ...mapped.map((m) => `    ${m.column},`),
    ].join("\n"),
    FORM_PARTS: form.fields,
    FORM_LAYOUT: [
      ...(formTabs ? [`        tabs={${JSON.stringify(formTabs)}}`] : []),
      ...(formColumns ? [`        columns={${formColumns}}`] : []),
    ].join("\n"),
    FORM_TREE: JSON.stringify(form.tree),
    TICK_REFS: JSON.stringify(form.refs),
    REF_LOOKUP_DECL: form.referenceFields.length
      ? `\nconst referenceFields: readonly { field: string; name: string }[] = ${JSON.stringify(form.referenceFields)};`
      : "",
    REF_LOOKUP_HELPERS: form.referenceFields.length
      ? `\nfunction idsAtPath(value: unknown, parts: string[]): string[] {\n  if (Array.isArray(value)) return value.flatMap((item) => idsAtPath(item, parts));\n  if (!parts.length) return typeof value === "string" && /^[a-z0-9]{8}$/iu.test(value) ? [value] : [];\n  if (!value || typeof value !== "object") return [];\n  const [head, ...rest] = parts;\n  return head && Object.hasOwn(value, head) ? idsAtPath((value as Record<string, unknown>)[head], rest) : [];\n}\nfunction mergeReferenceOptions(current: readonly { value: string; label: string }[], next: readonly { value: string; label: string }[]) {\n  return [...new Map([...current, ...next].map((option) => [option.value, option])).values()];\n}`
      : "",
    REF_LOAD_SELECTED: form.referenceFields.length
      ? `\n        void Promise.all(referenceFields.map(async ({ field }) => {\n          const ids = [...new Set(idsAtPath(record, field.split(".")))];\n          if (!ids.length) return [field, []] as const;\n          const options = await request<{ value: string; label: string }[]>(\`/api/${entitySlug}/lookup/\${encodeURIComponent(field)}?ids=\${ids.join(",")}\`);\n          return [field, options] as const;\n        })).then((entries) => setRefOptions((current) => Object.fromEntries(entries.map(([field, options]) => [field, mergeReferenceOptions(current[field] ?? [], options)])))).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load current references."));`
      : "",
    REF_LOOKUP_SETUP: form.referenceFields.length
      ? `\n  const [refOptions, setRefOptions] = useState<Record<string, { value: string; label: string }[]>>({});\n  const lookupTimers = useRef<Record<string, number>>({});\n  const lookupVersions = useRef<Record<string, number>>({});\n  const searchReference = (field: string, search: string) => {\n    window.clearTimeout(lookupTimers.current[field]);\n    const version = (lookupVersions.current[field] ?? 0) + 1;\n    lookupVersions.current[field] = version;\n    lookupTimers.current[field] = window.setTimeout(() => {\n      const query = new URLSearchParams({ search });\n      void request<{ value: string; label: string }[]>(\`/api/${entitySlug}/lookup/\${encodeURIComponent(field)}?\${query}\`).then((options) => {\n        if (lookupVersions.current[field] === version) setRefOptions((current) => ({ ...current, [field]: mergeReferenceOptions(current[field] ?? [], options) }));\n      }).catch((cause) => { if (lookupVersions.current[field] === version) setError(cause instanceof Error ? cause.message : "Could not load references."); });\n    }, 180);\n  };`
      : "",
    REF_LOOKUP_EFFECT: "",
    PUBLIC_OMIT: [
      ...new Set([
        "is_active",
        ...secrets.map((f) => f.name),
        ...lines.children.map((f) => f.name),
      ]),
    ]
      .map((name) => JSON.stringify(name))
      .join(" | "),
    PUBLIC_FIELDS: lines.children
      .map(
        (f) =>
          `  ${f.name}: ${f.type === "ticks" ? "string" : pascal(singularName(f.sample ?? fail(`Missing line module for ${f.name}.`)))}[];`,
      )
      .join("\n"),
    SERVICE_IMPORTS: serialize ? ", type Actor" : "",
    SERVICE_CONTRACT_IMPORTS: serialize
      ? 'import type { ListQuery, ListResult, ScrollResult } from "@codexsun/contracts";'
      : "",
    SERVICE_HELPERS: serialize ? publicHelpers : "",
    SERVICE_METHODS: publicService(pascal(singular), response, serialize),
    TEST_PERMISSIONS: lineOf
      ? "[]"
      : `[\n    "${entitySlug}.view",\n    "${entitySlug}.create",\n    "${entitySlug}.update",\n    "${entitySlug}.delete",\n    "${entitySlug}.restore",\n    "${entitySlug}.export",\n  ]`,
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
      ...secrets.map(
        (field) => `hashesPassword(${JSON.stringify(field.name)}, ${!field.optional})`,
      ),
      ...fields
        .filter((field) => field.type === "code")
        .map(
          (field) =>
            `autoCode(${JSON.stringify(field.name)}, ${JSON.stringify(field.prefix)}, ${Boolean(field.yearly)}, ${field.codePattern ? JSON.stringify(field.codePattern) : "undefined"}, ${field.start ?? 1})`,
        ),
    ].join(", "),
    SCHEMA_FIELDS: allMapped.map((m) => `  ${m.field.name}: ${m.zod},`).join("\n"),
    FILE_IMPORT: /type: "(?:image|images|file)"/u.test(form.fields)
      ? ", fileClient, type FileDetails"
      : "",
    FILE_PATH_IMPORT: /type: "(?:image|images|file)"/u.test(form.fields)
      ? `, ${camel(entitySlug)}Path`
      : "",
    FILE_CLIENT: /type: "(?:image|images|file)"/u.test(form.fields)
      ? `const fileApi = fileClient(${camel(entitySlug)}Path);`
      : "",
    FILE_SETUP: /type: "(?:image|images|file)"/u.test(form.fields)
      ? `  const [fileDetails, setFileDetails] = useState<Record<string, FileDetails>>({});
  useEffect(() => {
    if (!editing || !id) return;
    let cancelled = false;
    fileApi.list(id).then((rows) => {
      if (!cancelled) setFileDetails(Object.fromEntries(rows.map((row) => [row.uuid, row])));
    }).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load files.");
    });
    return () => { cancelled = true; };
  }, [editing, id]);`
      : "",
    FILE_PROP: /type: "(?:image|images|file)"/u.test(form.fields)
      ? `        files={{ upload: fileApi.upload, url: (uuid, thumb) => fileApi.url(id ?? "", uuid, thumb), details: fileDetails }}`
      : "",
    OPTION_LISTS: lists.length
      ? `\n${lists.map((list) => `export const ${list.name} = [${list.values.map((v) => JSON.stringify(v)).join(", ")}] as const;`).join("\n")}\n`
      : "",
    MIGRATION_IMPORTS: listNames.length
      ? `\nimport { ${listNames.join(", ")} } from "@${appSlug}/shared/${entity.group ? `${entity.group}/` : ""}${entitySlug}";`
      : "",
    FORM_IMPORTS: listNames.length ? `, ${listNames.join(", ")}` : "",
    TO_OPTIONS_IMPORT: listNames.length ? `import { toOptions } from "@codexsun/contracts";\n` : "",
    SEARCHABLE: textish.join(", "),
    REFERENCES: references.length ? `\n  references: [${references.join(", ")}],` : "",
    SAMPLE_INPUT: `{ ${allMapped.map((m) => `${m.field.name}: ${m.sample(1)}`).join(", ")} }`,
    EMPTY_TEST: fields.some(
      (field) =>
        !field.optional &&
        (["text", "email", "phone", "tel", "number", "decimal", "date", "select"].includes(
          field.type,
        ) ||
          ((field.type === "lines" || field.type === "ticks") && (field.min ?? 0) > 0)),
    )
      ? `test("${entitySlug} contract rejects an empty record", () => {
  assert.equal(${pascal(singular)}Schema.safeParse({}).success, false);
});`
      : `test("${entitySlug} contract rejects a non-record", () => {
  assert.equal(${pascal(singular)}Schema.safeParse(null).success, false);
});`,
    SEED_ROWS: [1, 2, 3]
      .map((i) => `  { ${allMapped.map((m) => `${m.field.name}: ${m.sample(i)}`).join(", ")} },`)
      .join("\n"),
    COLUMN_SPECS: [
      ...(lines.parentTable
        ? [`    column.parent("parent", ${JSON.stringify(lines.parentTable)}),`]
        : []),
      ...mapped.map((m) => `    ${m.column},`),
    ].join("\n"),
    COMPOSITE_UNIQUES: compositeUnique.length
      ? "\n" +
        compositeUnique
          .map((names, index) => {
            const parent = names.find((name) =>
              fields.some((field) => field.name === name && field.type === "ref"),
            );
            const value = names.find((name) => name !== parent);
            const indexName =
              parent && value
                ? `uq_${value}_in_${parent.replace(/_id$/u, "")}`
                : `uq_${table}_${index + 1}`;
            return `    await addUniqueIndex(db, ${JSON.stringify(table)}, ${JSON.stringify(indexName)}, [${names.map((name) => JSON.stringify(name)).join(", ")}]);`;
          })
          .join("\n")
      : "",
    UNIQUE_IMPORT: compositeUnique.length ? "addUniqueIndex, " : "",
    LIST_COLUMNS: fields
      .filter((field) => !["password", "lines", "ticks"].includes(field.type))
      .map(
        (field) =>
          `  { id: ${JSON.stringify(field.name)}, label: ${JSON.stringify(fieldLabel(field))}, value: (record) => ${field.type === "bool" ? `record.${field.name} ? "Yes" : "No"` : field.type === "ref" ? `referenceLabels[${JSON.stringify(field.name)}] === "NO_ACCESS" ? "No access" : referenceLabels[${JSON.stringify(field.name)}]?.[String(record.${field.name} ?? "")] ?? "Not found"` : `String(record.${field.name} ?? "")`},${field.name === "status" ? ' render: (record) => <span className="inline-flex rounded-full border px-2 py-0.5 text-xs capitalize">{record.status}</span>,' : ""} },`,
      )
      .concat(
        `  { id: "is_active", label: "Active", value: (record) => (record.is_active ? "Yes" : "No") },`,
      )
      .join("\n"),
    LIST_COLUMNS_TOP: fields.some((field) => field.type === "ref")
      ? ""
      : `const columns: EntityListColumn<${pascal(singular)}>[] = [\n${fields
          .filter((field) => !["password", "lines", "ticks"].includes(field.type))
          .map(
            (field) =>
              `  { id: ${JSON.stringify(field.name)}, label: ${JSON.stringify(fieldLabel(field))}, value: (record) => ${field.type === "bool" ? `record.${field.name} ? "Yes" : "No"` : `String(record.${field.name} ?? "")`},${field.name === "status" ? ' render: (record) => <span className="inline-flex rounded-full border px-2 py-0.5 text-xs capitalize">{record.status}</span>,' : ""} },`,
          )
          .concat(
            `  { id: "is_active", label: "Active", value: (record) => (record.is_active ? "Yes" : "No") },`,
          )
          .join("\n")}\n];`,
    LIST_COLUMNS_INNER: fields.some((field) => field.type === "ref")
      ? `  const columns: EntityListColumn<${pascal(singular)}>[] = [\n${fields
          .filter((field) => !["password", "lines", "ticks"].includes(field.type))
          .map(
            (field) =>
              `  { id: ${JSON.stringify(field.name)}, label: ${JSON.stringify(fieldLabel(field))}, value: (record) => ${field.type === "bool" ? `record.${field.name} ? "Yes" : "No"` : field.type === "ref" ? `referenceLabels[${JSON.stringify(field.name)}] === "NO_ACCESS" ? "No access" : referenceLabels[${JSON.stringify(field.name)}]?.[String(record.${field.name} ?? "")] ?? "Not found"` : `String(record.${field.name} ?? "")`},${field.name === "status" ? ' render: (record) => <span className="inline-flex rounded-full border px-2 py-0.5 text-xs capitalize">{record.status}</span>,' : ""} },`,
          )
          .concat(
            `  { id: "is_active", label: "Active", value: (record) => (record.is_active ? "Yes" : "No") },`,
          )
          .join("\n")}\n  ];`
      : "",
    REFERENCE_REQUEST_IMPORT: fields.some((field) => field.type === "ref")
      ? 'import { request } from "@codexsun/contracts";\n'
      : "",
    REFERENCE_LABELS: "",
    REFERENCE_SETUP: fields.some((field) => field.type === "ref") ? `\n  const [referenceLabels, setReferenceLabels] = useState<Record<string, Record<string, string> | "NO_ACCESS">>({});` : "",
    REFERENCE_QUERY: fields.some((field) => field.type === "ref") ? `
      const pageRows = (await ${camel(entitySlug)}Api.list({ per_page: 500, page: 1 })).items;
      const names = await Promise.all(${JSON.stringify(fields.filter((field) => field.type === "ref").map((field) => field.name))}.map(async (field) => {
        const ids = [...new Set(pageRows.map((record) => String(record[field as keyof ${pascal(singular)}] ?? "")).filter(Boolean))];
        if (!ids.length) return [field, {}] as const;
        try {
          const batches = Array.from({ length: Math.ceil(ids.length / 200) }, (_, index) => ids.slice(index * 200, (index + 1) * 200));
          const options = (await Promise.all(batches.map((batch) => request<{ value: string; label: string }[]>(\`/api/${entitySlug}/lookup/\${encodeURIComponent(field)}?ids=\${batch.join(",")}\`)))).flat();
          return [field, Object.fromEntries(options.map((option) => [option.value, option.label]))] as const;
        } catch (cause) {
          if (cause && typeof cause === "object" && "status" in cause && cause.status === 403) return [field, "NO_ACCESS"] as const;
          throw cause;
        }
      }));
      return { rows: pageRows, referenceLabels: Object.fromEntries(names) };` : `
      const result = await ${camel(entitySlug)}Api.list({ per_page: 500, page: 1 });
      return { rows: result.items, referenceLabels: {} };
    `,
    FORM_FIELDS: fields
      .filter((field) => field.type !== "lines" && field.type !== "ticks")
      .map((field) => {
        const config =
          field.type === "ref"
            ? `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(fieldLabel(field))}, type: "autocomplete", required: ${!field.optional}, options: refOptions[${JSON.stringify(field.name)}] ?? [] },`
            : field.type === "select"
              ? `{ name: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, type: "select", required: ${!field.optional}, options: toOptions(${camel(singular)}${pascal(field.name)}Options) },`
              : fieldConfig(field);
        return field.type === "textarea" || (field.type === "password" && !field.optional)
          ? config.replace("required: true", "required: false")
          : config;
      })
      .concat(`{ name: "is_active", label: "Active", type: "switch" },`)
      .join("\n"),
    INITIAL_VALUES: allMapped
      .map((m) => `  ${JSON.stringify(m.field.name)}: ${m.initial},`)
      .concat("  is_active: true,")
      .join("\n"),
  };
  const plan = new Map<string, string>();
  for (const [name, out] of MODULE_STUBS) {
    // A module on an existing table (e.g. cx_users) owns an "extend" migration: it adds only missing columns.
    const source = name === "migration" && options.table ? "migration-extend" : name;
    if (lineOf && (name === "web-api" || name === "list-page" || name === "form-page")) continue;
    plan.set(
      join(
        appRoot,
        out
          .replaceAll("<m>", entitySlug)
          .replace(
            /^(shared|api\/src\/modules|web\/src\/modules)\//u,
            `$1/${entity.group ? `${entity.group}/` : ""}`,
          ),
      ),
      await stub(appRoot, "module", source, values),
    );
  }
  const referenceFile = join(
    appRoot,
    "api/src/modules",
    entity.group ? `${entity.group}/${entitySlug}` : entitySlug,
    `${entitySlug}.reference.ts`,
  );
  if (entity.referenceData && !existsSync(referenceFile))
    plan.set(referenceFile, await stub(appRoot, "module", "reference", values));
  // Extra routes: made once, then the file is yours (never replaced).
  const modulePath = `${entity.group ? `${entity.group}/` : ""}${entitySlug}`;
  const routesFile = join(appRoot, "api/src/modules", modulePath, `${entitySlug}.routes.ts`);
  if (withRoutes && !existsSync(routesFile))
    plan.set(routesFile, await stub(appRoot, "module", "routes", values));
  const repositoryFile = join(
    appRoot,
    "api/src/modules",
    modulePath,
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
  if (lineOf && !options.dryRun) {
    const parent =
      config.entities.find((item) => item.slug === lineOf) ?? fail(`Missing parent ${lineOf}.`);
    await makeModule(
      appSlug,
      parent.slug,
      "",
      {
        dryRun: false,
        force: true,
        table: parent.table,
        desk: parent.desk,
        routes: parent.routes,
        repository: parent.repository,
        lineOf: parent.lineOf,
      },
      parent.fields,
    );
  }
  if (!options.dryRun)
    console.log(
      `module ${entitySlug}: table ${values.TABLE}${options.table ? " (existing)" : ""}, API /api/${entitySlug} (permissions ${entitySlug}.view …), contract @${appSlug}/shared/${entity.group ? `${entity.group}/` : ""}${entitySlug}, menu in the ${desk} desk. Restart the server.`,
    );
}
