import { posix } from "node:path";
import { camel, pascal, title } from "./core/text.ts";
import type { AppConfig, EntityConfig, Field } from "./core/types.ts";
import { fieldConfig, moduleField } from "./fields.ts";

export function singularName(name: string) {
  return name.endsWith("ies") ? `${name.slice(0, -3)}y` : name.endsWith("s") ? name.slice(0, -1) : name;
}

export const tickName = (entity: string, field: string) => `${camel(entity)}${pascal(field)}Ticks`;
export const tickTable = (table: string, field: string) => `${table}_${field}`;

/** Compile a module's ordered children and its tick selections into the same line storage used by the framework. */
export function lineParts(app: string, entity: EntityConfig, config: AppConfig, table: string) {
  const children = entity.fields.filter((f) => f.type === "lines" || f.type === "ticks");
  const ticks = children.filter((f) => f.type === "ticks");
  const lines = children.filter((f) => f.type === "lines");
  const schemaImports = lines.map((f) => {
    const child = config.entities.find((entry) => entry.slug === f.sample);
    const name = f.sample!;
    const model = pascal(singularName(name));
    const contractPath = child?.group ? `${child.group}/${name}` : name;
    return `import { type ${model}, ${model}Schema } from "@${app}/shared/${contractPath}";`;
  }).join("\n");
  const moduleDirectory = `${entity.group ? `${entity.group}/` : ""}${entity.slug}`;
  const moduleImports = lines.map((f) => {
    const child = config.entities.find((entry) => entry.slug === f.sample);
    const childDirectory = `${child?.group ? `${child.group}/` : ""}${f.sample}`;
    let importPath = posix.relative(moduleDirectory, childDirectory);
    if (!importPath.startsWith(".")) importPath = `./${importPath}`;
    return `import { ${camel(f.sample!)}Module } from "${importPath}/${f.sample}.module.ts";`;
  }).join("\n");
  const tickSchemas = ticks.map((f) => {
    const name = tickName(entity.slug, f.name);
    return `export const ${name}Schema = z.object({ code: field.text("Code") });`;
  }).join("\n");
  const tickModuleSchemas = ticks.map((f) => `${tickName(entity.slug, f.name)}Schema`);
  const tickModules = ticks.map((f) => {
    const name = tickName(entity.slug, f.name);
    return `const ${name}Module = defineModule<BaseRecord & { code: string }>({ name: ${JSON.stringify(`${entity.slug}-${f.name}`)}, table: ${JSON.stringify(tickTable(table, f.name))}, label: "Selection", schema: ${name}Schema, lineOf: ${JSON.stringify(entity.slug)} });`;
  }).join("\n");
  const mounts = children.map((f) => {
    const module = f.type === "ticks" ? `${tickName(entity.slug, f.name)}Module` : `${camel(f.sample!)}Module`;
    return `{ field: ${JSON.stringify(f.name)}, module: ${module}, lines: ${module}.lines }`;
  }).join(", ");
  const schema = (f: Field) => {
    const schemaName = f.type === "lines" ? `${pascal(singularName(f.sample!))}Schema` : `${tickName(entity.slug, f.name)}Schema`;
    const checked = `field.lines(${schemaName}${f.min === undefined ? "" : `, { min: ${f.min} }`})${f.max === undefined ? "" : `.max(${f.max})`}`;
    return f.type === "lines"
      ? checked
      : `z.union([z.array(z.string()), field.lines(${schemaName})]).transform((rows) => rows.map((row) => typeof row === "string" ? { code: row } : row)).pipe(${checked})`;
  };
  const parentTable = entity.lineOf
    ? (config.entities.find((e) => e.slug === entity.lineOf)?.table ?? entity.lineOf.replaceAll("-", "_"))
    : undefined;
  const tickCreates = ticks.map((f) =>
    `await createTable(db, ${JSON.stringify(tickTable(table, f.name))}, [column.parent("parent", ${JSON.stringify(table)}), column.text("code", 190)]);`,
  ).join("\n    ");
  const tickDrops = [...ticks].reverse().map((f) =>
    `await dropTable(db, ${JSON.stringify(tickTable(table, f.name))});`,
  ).join("\n    ");
  return { children, ticks, lines, schemaImports, moduleImports, tickSchemas, tickModuleSchemas,
    tickModules, mounts, schema, parentTable, tickCreates, tickDrops };
}

/** Generate nested form configs and a description used to convert tick records to and from selections. */
export function formParts(entity: EntityConfig, config: AppConfig) {
  const refs = new Set<string>();
  const referenceFields: Array<{ field: string; name: string }> = [];
  const seen = new Set<string>();
  const render = (fields: Field[], prefix = ""): string => fields.map((f) => {
    if (f.type === "lines") {
      const child = config.entities.find((e) => e.slug === f.sample);
      const nested = child && !seen.has(child.slug) ? (() => {
        seen.add(child.slug);
        const out = render(child.fields, `${prefix}${f.name}.`);
        seen.delete(child.slug);
        return out;
      })() : "";
      return `{ name: ${JSON.stringify(f.name)}, label: ${JSON.stringify(title(f.name))}, type: "lines", fields: [${nested}]${f.min === undefined ? "" : `, minBlocks: ${f.min}`}${f.max === undefined ? "" : `, maxBlocks: ${f.max}`} },`;
    }
    if (f.type === "ticks") {
      refs.add(f.ref!);
      return `{ name: ${JSON.stringify(f.name)}, label: ${JSON.stringify(title(f.name))}, type: "ticks", options: tickOptions[${JSON.stringify(f.ref)}] ?? [] },`;
    }
    if (f.type === "ref") {
      const path = `${prefix}${f.name}`;
      referenceFields.push({ field: path, name: f.name });
      return `{ name: ${JSON.stringify(f.name)}, label: ${JSON.stringify(title(f.name))}, type: "autocomplete", required: ${!f.optional}, options: refOptions[${JSON.stringify(path)}] ?? [], onSearch: (query) => searchReference(${JSON.stringify(path)}, query) },`;
    }
    const rendered = fieldConfig(f);
    return f.type === "password" && !f.optional ? rendered.replace("required: true", "required: false") : rendered;
  }).join("\n");
  seen.add(entity.slug);
  const fields = render(entity.fields);
  const tree = (item: EntityConfig, visited = new Set<string>()): unknown => {
    if (visited.has(item.slug)) return {};
    const next = new Set(visited).add(item.slug);
    return Object.fromEntries(item.fields.flatMap((f) => {
      if (f.type === "ticks") return [[f.name, "ticks"]];
      if (f.type !== "lines") return [];
      const child = config.entities.find((e) => e.slug === f.sample);
      return [[f.name, child ? tree(child, next) : {}]];
    }));
  };
  return { fields, refs: [...refs], referenceFields, tree: tree(entity) };
}

export function fieldRule(f: Field, model: string) {
  return moduleField(f, model);
}

export function responseTree(entity: EntityConfig, config: AppConfig, visited = new Set<string>()): unknown {
  if (visited.has(entity.slug)) return {};
  const next = new Set(visited).add(entity.slug);
  return Object.fromEntries(entity.fields.flatMap((field) => {
    if (field.type === "bool") return [[field.name, "bool"]];
    if (field.type === "ticks") return [[field.name, "ticks"]];
    if (field.type !== "lines") return [];
    const child = config.entities.find((item) => item.slug === field.sample);
    const nested = child ? responseTree(child, config, next) : {};
    return Object.keys(nested as object).length ? [[field.name, nested]] : [];
  }));
}

/** Public responses expose ticks as codes while line services retain the row ids needed for history. */
export function publicService(model: string, tree: unknown, enabled: boolean) {
  if (!enabled) return "";
  return `
  private readonly lineTree: LineTree = ${JSON.stringify(tree)};

  override async list(query: ListQuery): Promise<ListResult<${model}>> {
    const result = await super.list(query);
    return { ...result, items: result.items.map((row) => publicRecord(row, this.lineTree) as ${model}) };
  }

  override async scroll(query: ListQuery): Promise<ScrollResult<${model}>> {
    const result = await super.scroll(query);
    return { ...result, items: result.items.map((row) => publicRecord(row, this.lineTree) as ${model}) };
  }

  override async get(uuid: string): Promise<${model}> {
    return publicRecord(await super.get(uuid), this.lineTree) as ${model};
  }

  override async create(input: unknown, actor: Actor): Promise<${model}> {
    return publicRecord(await super.create(input, actor), this.lineTree) as ${model};
  }

  override async update(uuid: string, input: unknown, actor: Actor): Promise<${model}> {
    const previous = await super.get(uuid) as unknown as Record<string, unknown>;
    const prepared = prepareRecord(input as Record<string, unknown>, previous, this.lineTree);
    return publicRecord(await super.update(uuid, prepared, actor), this.lineTree) as ${model};
  }

  override async restore(uuid: string, actor: Actor, version?: string): Promise<${model}> {
    return publicRecord(await super.restore(uuid, actor, version), this.lineTree) as ${model};
  }`;
}

export const publicHelpers = `
type LineTree = { [name: string]: "ticks" | "bool" | LineTree };

function publicRecord(value: unknown, tree: LineTree): Record<string, unknown> {
  const record = { ...(value as Record<string, unknown>) };
  for (const [name, kind] of Object.entries(tree)) {
    if (kind === "bool") {
      if (record[name] !== undefined && record[name] !== null) record[name] = Boolean(record[name]);
      continue;
    }
    if (!Array.isArray(record[name])) continue;
    const rows = record[name] as Record<string, unknown>[];
    record[name] = kind === "ticks" ? rows.map((row) => String(row.code)) : rows.map((row) => publicRecord(row, kind));
  }
  return record;
}

function prepareRecord(value: Record<string, unknown>, previous: Record<string, unknown>, tree: LineTree): Record<string, unknown> {
  const record = { ...value };
  for (const [name, kind] of Object.entries(tree)) {
    if (kind === "bool") continue;
    if (!Array.isArray(record[name])) continue;
    const rows = record[name] as unknown[];
    const old = Array.isArray(previous[name]) ? previous[name] as Record<string, unknown>[] : [];
    record[name] = kind === "ticks"
      ? rows.map((row) => {
          const item = typeof row === "string" ? { code: row } : row as Record<string, unknown>;
          return { ...old.find((prior) => prior.code === item.code), ...item };
        })
      : rows.map((row) => {
          const item = row as Record<string, unknown>;
          return prepareRecord(item, old.find((prior) => prior.uuid && prior.uuid === item.uuid) ?? {}, kind);
        });
  }
  return record;
}
`;
