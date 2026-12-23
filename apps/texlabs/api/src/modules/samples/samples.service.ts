import { BaseService } from "@codexsun/framework";
import type { Sample, SampleInput } from "./samples.schema.ts";

/** Business rules for Samples go in the hooks (beforeCreate, beforeUpdate, afterCreate, …). */
export class SamplesService extends BaseService<Sample, SampleInput> {}
