import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { template, writePlan } from "./core/files.ts";
import { root } from "./core/paths.ts";
import { assertListGenerationCompatible } from "./list-generation-compat.ts";
import { menuIconNames } from "./menu-icons.ts";
import { fail, pascal, slug, title } from "./core/text.ts";
import type { AppConfig, EntityConfig } from "./core/types.ts";
import { fieldConfig, fieldValue, parseFields } from "./fields.ts";

/** cx make page <app> <entity>: a list + form with sample data only (mock-ups), and the desk menu routes. */

export async function makePage(
  appName: string,
  entityName: string,
  fieldsArg: string,
  options: { dryRun: boolean; force: boolean },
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
  await assertListGenerationCompatible(appRoot, appSlug, "page");
  const fields = parseFields(fieldsArg);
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
  };
  const prior = config.entities.findIndex((item) => item.slug === entitySlug);
  if (prior >= 0) config.entities[prior] = entity;
  else config.entities.push(entity);
  config.generatedBy = "cx";
  const componentName = pascal(entitySlug);
  const modelName = pascal(singular);
  const modelFields = fields.map((field) => `  ${field.name}: string;`).join("\n");
  const sampleRows = [0, 1, 2]
    .map(
      (index) =>
        `  { uuid: ${JSON.stringify(`${entitySlug}-${index + 1}`)}, ${fields.map((field) => `${field.name}: ${JSON.stringify(fieldValue(field, index))}`).join(", ")} },`,
    )
    .join("\n");
  const listColumns = fields
    .map(
      (field) =>
        `  { id: ${JSON.stringify(field.name)}, label: ${JSON.stringify(title(field.name))}, value: (record) => record.${field.name},${field.name === "status" ? ' render: (record) => <span className="inline-flex rounded-full border px-2 py-0.5 text-xs capitalize">{record.status}</span>,' : ""} },`,
    )
    .join("\n");
  const formFields = fields.map(fieldConfig).join("\n");
  const initialValues = fields
    .map(
      (field) =>
        `  ${JSON.stringify(field.name)}: ${JSON.stringify(field.type === "select" ? (field.options?.[0] ?? "") : "")},`,
    )
    .join("\n");
  const values = {
    ENTITY_SLUG: entitySlug,
    ENTITY_LABEL: entity.label,
    ENTITY_LOWER: entitySlug,
    COMPONENT_NAME: componentName,
    MODEL_NAME: modelName,
    MODEL_FIELDS: modelFields,
    SAMPLE_ROWS: sampleRows,
    LIST_COLUMNS: listColumns,
    FORM_FIELDS: formFields,
    INITIAL_VALUES: initialValues,
  };
  const plan = new Map<string, string>();
  const entityRoot = join(appRoot, "web/src/generated/entities", entitySlug);
  for (const name of ["model.ts", "list.page.tsx", "form.page.tsx"] as const) {
    plan.set(join(entityRoot, name), await template(`page/${name}`, values));
  }
  plan.set(join(appRoot, "web/src/generated/routes.tsx"), await webRoutes(config));
  plan.set(configPath, `${JSON.stringify(config, null, 2)}\n`);
  await writePlan(plan, options.dryRun, options.force, join(appRoot, ".cx/generated.json"));
}

/** web/src/generated/routes.tsx: every page (sample data) and module (real API) in the user desk menu. */
export async function webRoutes(config: AppConfig) {
  const visible = config.entities.filter((item) => !item.lineOf);
  const icons = menuIconNames(visible.map((item) => item.slug));
  const imports = visible
    .flatMap((item) => {
      const component = pascal(item.slug);
      const modulePath = item.group ? `${item.group}/${item.slug}` : item.slug;
      const dir = item.kind === "module" ? `../modules/${modulePath}` : `./entities/${item.slug}`;
      return [
        `import { ${component}ListPage } from "${dir}/list.page.tsx";`,
        `import { ${component}FormPage } from "${dir}/form.page.tsx";`,
      ];
    })
    .join("\n");
  const iconImports = `import { ${[...new Set(Object.values(icons))].join(", ")} } from "lucide-react";`;
  const entries = visible
    .map(
      (item) =>
        `  { slug: ${JSON.stringify(item.slug)}, ${item.group ? `group: ${JSON.stringify(item.group)}, ` : ""}label: ${JSON.stringify(item.label)}, singular: ${JSON.stringify(item.singular)}, desk: ${JSON.stringify(item.desk ?? "user")}, icon: ${icons[item.slug]}, ListPage: ${pascal(item.slug)}ListPage, FormPage: ${pascal(item.slug)}FormPage },`,
    )
    .join("\n");
  return template("page/routes.tsx", {
    ENTITY_IMPORTS: imports,
    ICON_IMPORTS: iconImports,
    ENTITY_ENTRIES: entries,
  });
}
