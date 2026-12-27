// Same test logins in every app on this computer: sa@sa.test, admin@admin.test, user@user.test,
// all with the one simple password (USER_PASSWORD in apps/texlabs/.env). Never for production.
// Usage: node tools/dev-logins.mjs <app folder> [more folders]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const root = resolve(import.meta.dirname, "..");
const password = parseEnv(readFileSync(join(root, "apps/texlabs/.env"), "utf8")).USER_PASSWORD;
if (!password) throw new Error("USER_PASSWORD is missing in apps/texlabs/.env");
const DESKS = [["sa", "Super Admin", "SA", "sa@sa.test"], ["admin", "Admin", "ADMIN", "admin@admin.test"], ["user", "User", "USER", "user@user.test"]];

const setEnv = (text, key, value) => {
  const line = new RegExp(`^${key}=.*$`, "m");
  return line.test(text) ? text.replace(line, () => `${key}=${value}`) : `${text.replace(/\s*$/, "\n")}${key}=${value}\n`;
};

async function run(folder) {
  const dir = resolve(folder), file = join(dir, ".env");
  if (!existsSync(file)) return "no .env, skipped";
  let text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const env = parseEnv(text);
  if (env.NODE_ENV === "production") throw new Error("production is never changed");
  if (!["127.0.0.1", "localhost"].includes(env.DB_HOST ?? "127.0.0.1")) throw new Error("only a database on this computer");
  if (!/_dev$/.test(env.DB_NAME ?? "")) throw new Error("only a database that ends in _dev");
  const need = createRequire(join(root, "packages/framework/package.json"));
  const mysql = need("mysql2/promise");
  const { hashPassword } = await import(pathToFileURL(join(root, "packages/framework/src/index.ts")).href);
  const db = await mysql.createConnection({ host: env.DB_HOST ?? "127.0.0.1", port: Number(env.DB_PORT ?? 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
  const done = [];
  try {
    await db.beginTransaction();
    const hash = await hashPassword(password);
    const find = async email => (await db.execute("SELECT id, role FROM cx_users WHERE email = ?", [email]))[0][0];
    for (const [role, , key, email] of DESKS) {
      const old = env[`${key}_EMAIL`]?.trim().toLowerCase();
      const row = await find(email) ?? (old && /\.test$/.test(old) ? await find(old) : undefined);
      if (!row) { done.push(`${role}: made at next start`); continue; }
      if (row.role !== role) throw new Error(`${email} has the role ${row.role}, expected ${role}`);
      await db.execute("UPDATE cx_users SET email = ?, password_hash = ? WHERE id = ?", [email, hash, row.id]);
      done.push(`${role}: set`);
    }
    for (const key of Object.keys(env).filter(k => /^DEMO_.*_EMAIL$/.test(k))) {
      const row = await find(env[key].trim().toLowerCase());
      if (row && /\.test$/.test(env[key].trim())) { await db.execute("UPDATE cx_users SET password_hash = ? WHERE id = ?", [hash, row.id]); text = setEnv(text, key.replace("_EMAIL", "_PASSWORD"), password); done.push(`${env[key]}: set`); }
    }
    for (const [, , key, email] of DESKS) { text = setEnv(text, `${key}_EMAIL`, email); text = setEnv(text, `${key}_PASSWORD`, password); }
    await db.commit();
    writeFileSync(file, text);
  } catch (error) { await db.rollback(); throw error; } finally { await db.end(); }
  return `${env.DB_NAME} · ${done.join(", ")}`;
}

const folders = process.argv.slice(2);
if (!folders.length) { console.error("Usage: node tools/dev-logins.mjs <app folder> [more folders]"); process.exit(1); }
for (const folder of folders) {
  try { console.log(folder, "|", await run(folder)); } catch (error) { process.exitCode = 1; console.log(folder, "| not changed:", error.message); }
}
