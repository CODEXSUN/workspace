import type { PrivateFileRule } from "@codexsun/contracts";
import type { z } from "zod";
import { allowed } from "@codexsun/contracts";
import type { Actor } from "../contracts/index.ts";
import { HttpError } from "../http/errors.ts";
import type { ModuleLine } from "../module/define-module.ts";

export function fileRules(schema: z.ZodObject): Map<string, PrivateFileRule> {
  const rules = new Map<string, PrivateFileRule>();
  for (const [key, value] of Object.entries(schema.shape)) {
    const rule = (value as z.ZodType).meta()?.privateFile as PrivateFileRule | undefined;
    if (rule) rules.set(key, rule);
  }
  return rules;
}

export function allFileRules(schema: z.ZodObject, lines: ModuleLine[], prefix = ""): Map<string, PrivateFileRule> {
  const rules = new Map([...fileRules(schema)].map(([key, rule]) => [prefix + key, rule]));
  for (const line of lines)
    for (const [key, rule] of allFileRules(line.module.schema, line.lines ?? [], prefix + line.field + "."))
      rules.set(key, rule);
  return rules;
}

export function permits(actor: Actor, rights: string | string[] | undefined): boolean {
  if (!actor.uuid || actor.role === "sa") return true;
  if (!rights) return true;
  return (Array.isArray(rights) ? rights : [rights]).some((right) => allowed({ permissions: actor.permissions ?? [] }, right));
}

export function requireChange(actor: Actor, rule: PrivateFileRule) {
  if (!permits(actor, rule.change)) throw new HttpError(403, "forbidden", "You cannot change this file.");
}

export const fileLimit = (rule: PrivateFileRule, type?: string) =>
  rule.maxBytes ?? (rule.kind === "file" && (type === "application/pdf" || !type) ? 10 : 5) * 1024 * 1024;
