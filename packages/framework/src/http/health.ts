import type { FastifyInstance } from "fastify";
import { type Database, pingDatabase } from "../database/connection.ts";

/** GET /api/health: the same in every app. */
export function registerHealth(app: FastifyInstance, db: Database, version: string): void {
  app.get(
    "/api/health",
    {
      schema: {
        tags: ["system"],
        summary: "Server and database status",
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string", enum: ["ok", "degraded"] },
              version: { type: "string" },
              database: { type: "string", enum: ["ok", "down"] },
              uptime: { type: "number" },
            },
          },
        },
      },
    },
    async () => {
      const database = (await pingDatabase(db)) ? "ok" : "down";
      return {
        status: database === "ok" ? "ok" : "degraded",
        version,
        database,
        uptime: Math.round(process.uptime()),
      };
    },
  );
}
