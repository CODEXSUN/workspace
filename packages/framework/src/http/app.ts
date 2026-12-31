import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import compress from "@fastify/compress";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify, { type FastifyInstance } from "fastify";
import type { Env } from "../env.ts";
import { registerErrorHandler } from "./errors.ts";

export type CreateAppOptions = {
  env: Env;
  name: string;
  version: string;
  /** Folder with the built web app (index.html). Served at / with SPA fallback: one port for web + API. */
  webDist?: string;
};

function readStartFiles(webDist: string): Map<string, Buffer> {
  const root = resolve(webDist);
  const indexPath = resolve(root, "index.html");
  if (!existsSync(indexPath)) return new Map();
  const indexHtml = readFileSync(indexPath);
  const files = new Map<string, Buffer>([["/index.html", indexHtml]]);
  for (const match of indexHtml.toString("utf8").matchAll(/\b(?:href|src)=["'](\/assets\/[^"']+)["']/gi)) {
    const assetUrl = new URL(match[1]!, "http://localhost");
    const assetPath = assetUrl.pathname;
    const diskPath = resolve(root, `.${assetPath}`);
    const rel = relative(root, diskPath);
    if (!rel || rel.startsWith("..") || existsSync(diskPath) === false || files.has(assetPath)) continue;
    files.set(assetPath, readFileSync(diskPath));
  }
  return files;
}

function startAssetType(path: string): string {
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".js") || path.endsWith(".mjs")) return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

/** Fastify app with the shared error format, OpenAPI at /openapi.json and docs at /docs. */
export async function createApp({
  env,
  name,
  version,
  webDist,
}: CreateAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: env.LOG_LEVEL } });
  registerErrorHandler(app);
  // Fast first load: brotli/gzip for every response over 1 KB (JS, CSS, HTML, JSON).
  await app.register(compress, { threshold: 1024 });
  await app.register(swagger, { openapi: { info: { title: `${name} API`, version } } });
  await app.register(swaggerUi, { routePrefix: "/docs" });
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  if (webDist && existsSync(webDist)) {
    // Read index.html and the entry assets at startup so a cold first request does not hit the disk.
    const startFiles = readStartFiles(webDist);
    // Non-entry files are looked up per request; startup HTML/assets stay paired.
    await app.register(fastifyStatic, {
      root: webDist,
      // Hashed build files never change: cache them for a year. index.html is always re-checked,
      // so a new deploy shows up at once.
      setHeaders: (reply, path) => {
        const file = path.replaceAll("\\", "/");
        if (file.includes("/assets/"))
          reply.header("cache-control", "public, max-age=31536000, immutable");
        else if (file.endsWith(".html")) reply.header("cache-control", "no-cache");
        else reply.header("cache-control", "public, max-age=3600");
      },
    });
    for (const [path, body] of startFiles) {
      if (path === "/index.html") {
        for (const route of ["/", "/index.html"]) {
          app.get(route, { schema: { hide: true } }, async (_request, reply) =>
            reply.header("cache-control", "no-cache").type("text/html; charset=utf-8").send(body),
          );
        }
        continue;
      }
      app.get(path, { schema: { hide: true } }, async (_request, reply) =>
        reply.header("cache-control", "public, max-age=31536000, immutable").type(startAssetType(path)).send(body),
      );
    }
    // SPA fallback: unknown GET pages return index.html; API, docs and missing files stay 404 as JSON.
    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split("?")[0] ?? "";
      const api = path.startsWith("/api") || path.startsWith("/docs");
      const file = /\.[a-z0-9]+$/i.test(path); // a missing asset is a real 404, not the SPA page
      if (request.method === "GET" && !api && !file) {
        const indexHtml = startFiles.get("/index.html");
        if (indexHtml) return reply.header("cache-control", "no-cache").type("text/html; charset=utf-8").send(indexHtml);
        return reply.sendFile("index.html");
      }
      return reply.status(404).type("application/problem+json").send({
        type: "/errors/not-found",
        title: "Not found",
        status: 404,
      });
    });
  }
  return app;
}
