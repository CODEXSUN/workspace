import "dotenv/config";
import { z } from "zod";

/** Every server reads the same env shape. Dev values live in .env (never committed). */
export const EnvSchema = z.object({
  /** Display name of the app (logs, API title, login page, top menu, tab title). */
  APP_NAME: z.string().min(1),
  /** production turns on Secure cookies and other production-only behaviour. */
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().positive().default(3400),
  DB_HOST: z.string().default("127.0.0.1"),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(""),
  DB_NAME: z.string().min(1),
  /** Database connections per server. Raise for busy servers (each request holds one only while it runs). */
  DB_POOL: z.coerce.number().int().min(1).max(200).default(10),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return EnvSchema.parse(source);
}
