import { BaseRepository, type Database } from "@codexsun/framework";
import type { Sample } from "./samples.schema.ts";

export const createSamplesRepo = (db: Database) =>
  new BaseRepository<Sample>(db, "texlabs_samples", { searchable: ["code", "customer"] });
