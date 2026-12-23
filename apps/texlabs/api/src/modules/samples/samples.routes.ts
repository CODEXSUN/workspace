import { type Database, type FastifyInstance, registerCrudRoutes } from "@codexsun/framework";
import { requireUser } from "@codexsun/platform";
import { createSamplesRepo } from "./samples.repo.ts";
import { SampleSchema } from "./samples.schema.ts";
import { SamplesService } from "./samples.service.ts";

/** /api/samples: list, get, create, update, delete. Signed-in users only (add roles: requireUser(db, ["admin"])). */
export function registerSamples(app: FastifyInstance, db: Database): void {
  const service = new SamplesService(createSamplesRepo(db), SampleSchema, "Sample");
  registerCrudRoutes(app, {
    path: "/api/samples",
    tag: "samples",
    service,
    schema: SampleSchema,
    guard: requireUser(db),
  });
}
