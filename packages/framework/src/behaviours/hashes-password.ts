import type { IBehaviour } from "../contracts/index.ts";
import { HttpError } from "../http/errors.ts";
import { hashPassword } from "../security/passwords.ts";

/**
 * Password field: required on create, optional on edit (blank = keep the old one).
 * Stored only as "<field>_hash" (scrypt); the plain value never reaches the database or the API.
 */
export function hashesPassword(field = "password", required = true): IBehaviour {
  const hashed = async (values: Record<string, unknown>) => {
    const { [field]: plain, ...rest } = values;
    return plain ? { ...rest, [`${field}_hash`]: await hashPassword(String(plain)) } : rest;
  };
  return {
    name: `hashesPassword(${field})`,
    async beforeCreate(values) {
      if (required && !values[field])
        throw new HttpError(422, "validation", "Invalid input", [
          { path: [field], message: "Password is required." },
        ]);
      return hashed(values);
    },
    beforeUpdate: hashed,
  };
}
