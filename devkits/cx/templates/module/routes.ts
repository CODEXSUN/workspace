import { type Database, type FastifyInstance, registerCrudRoutes } from "@codexsun/framework";
import { requireUser } from "@codexsun/platform";
import { create{{COMPONENT_NAME}}Repo } from "./{{ENTITY_SLUG}}.repo.ts";
import { {{MODEL_NAME}}Schema } from "./{{ENTITY_SLUG}}.schema.ts";
import { {{COMPONENT_NAME}}Service } from "./{{ENTITY_SLUG}}.service.ts";

/** /api/{{ENTITY_SLUG}}: list, get, create, update, delete. Signed-in users only (add roles: requireUser(db, ["admin"])). */
export function register{{COMPONENT_NAME}}(app: FastifyInstance, db: Database): void {
  const service = new {{COMPONENT_NAME}}Service(create{{COMPONENT_NAME}}Repo(db), {{MODEL_NAME}}Schema, "{{SINGULAR_LABEL}}");
  registerCrudRoutes(app, {
    path: "/api/{{ENTITY_SLUG}}",
    tag: "{{ENTITY_SLUG}}",
    service,
    schema: {{MODEL_NAME}}Schema,
    guard: requireUser(db),
  });
}
