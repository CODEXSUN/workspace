import { z } from "zod";

/**
 * Fields every record has, in every module (fixed standard). The server fills them; a module never defines them.
 * `id` (whole number) also exists but never leaves the server.
 */
export type BaseRecord = {
  /** Public id: 8 letters/digits, used in URLs, APIs and by other apps. */
  uuid: string;
  is_active: boolean;
  /** uuid of the user who created / last changed it (null for system or seed data). */
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  /** Response-only order for a row stored as a parent's line. */
  position?: number;
  /** Response-only content version for a module that saves lines with its parent. */
  version?: string;
};

/** Names of the common fields (forms and lists skip or handle these themselves). */
export const BASE_FIELDS = [
  "uuid",
  "is_active",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
] as const;

/**
 * A module's input schema: its own fields plus the one common field a person may set (is_active).
 * Use it in every contract: `export const SampleSchema = defineSchema({ code: z.string() })`.
 */
export function defineSchema<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.object({ ...shape, is_active: z.boolean().default(true) });
}
