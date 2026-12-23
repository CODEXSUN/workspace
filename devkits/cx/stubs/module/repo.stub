import { BaseRepository, type Database } from "@codexsun/framework";
import type { {{MODEL_NAME}} } from "./{{ENTITY_SLUG}}.schema.ts";

export const create{{COMPONENT_NAME}}Repo = (db: Database) =>
  new BaseRepository<{{MODEL_NAME}}>(db, "{{TABLE}}", { searchable: [{{SEARCHABLE}}] });
