import { z } from "zod";

/** Sample: the only place its fields are defined. Used by the API, the migration and the web form. */
export const SampleSchema = z.object({
  code: z.string().trim().min(1, "Code is required").max(190),
  customer: z.string().trim().min(1, "Customer is required").max(190),
  received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date"),
  status: z.enum(["received", "testing", "done"]),
  notes: z.string().max(5000).default(""),
});

export type SampleInput = z.input<typeof SampleSchema>;
export type Sample = z.output<typeof SampleSchema> & { uuid: string; created_at: string; updated_at: string };
