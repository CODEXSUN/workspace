import { z } from "zod";

/** {{SINGULAR_LABEL}}: the only place its fields are defined. Used by the API, the migration and the web form. */
export const {{MODEL_NAME}}Schema = z.object({
{{SCHEMA_FIELDS}}
});

export type {{MODEL_NAME}}Input = z.input<typeof {{MODEL_NAME}}Schema>;
export type {{MODEL_NAME}} = z.output<typeof {{MODEL_NAME}}Schema> & { uuid: string; created_at: string; updated_at: string };
