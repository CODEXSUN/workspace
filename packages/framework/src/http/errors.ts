import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";

/** One error format for every API: application/problem+json with type /errors/<kind>. */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly kind: string;
  /** Field errors for 422, e.g. [{ path: ["password"], message: "Password is required." }]. */
  readonly issues?: Array<{ path: Array<string | number>; message: string }>;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    kind: string,
    message: string,
    issues?: Array<{ path: Array<string | number>; message: string }>,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.kind = kind;
    this.issues = issues;
    this.details = details;
  }
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(422).type("application/problem+json").send({
        type: "/errors/validation",
        title: "Invalid input",
        status: 422,
        issues: error.issues,
      });
    }
    const known = error instanceof HttpError ? error : null;
    if (!known) request.log.error(error);
    const status = known?.statusCode ?? 500;
    const kind = known?.kind ?? "internal";
    const title = known?.message ?? "Internal server error";
    return reply
      .status(status)
      .type("application/problem+json")
      .send({
        type: `/errors/${kind}`,
        code: kind,
        title,
        status,
        ...(known?.issues ? { issues: known.issues } : {}),
        ...(known?.details ?? {}),
      });
  });
}
