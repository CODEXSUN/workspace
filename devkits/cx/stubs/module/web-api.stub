import type { {{MODEL_NAME}}, {{MODEL_NAME}}Input } from "../../../../api/src/modules/{{ENTITY_SLUG}}/{{ENTITY_SLUG}}.schema.ts";

export type { {{MODEL_NAME}}, {{MODEL_NAME}}Input };

/** Thrown for a failed request; `fields` holds per-field messages from the server (422). */
export class ApiError extends Error {
  readonly fields: Record<string, string>;
  constructor(message: string, fields: Record<string, string> = {}) {
    super(message);
    this.fields = fields;
  }
}

const base = "/api/{{ENTITY_SLUG}}";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: init.body ? { "content-type": "application/json", accept: "application/json" } : { accept: "application/json" },
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as
    | { title?: string; issues?: Array<{ path: Array<string | number>; message: string }> }
    | null;
  if (!response.ok) {
    const fields = Object.fromEntries((body?.issues ?? []).map((issue) => [String(issue.path[0]), issue.message]));
    throw new ApiError(body?.title ?? "Something went wrong. Please try again.", fields);
  }
  return body as T;
}

export const {{CAMEL}}Api = {
  list: (search = "") =>
    request<{ items: {{MODEL_NAME}}[]; total: number }>(`${base}?per_page=500${search ? `&search=${encodeURIComponent(search)}` : ""}`),
  get: (uuid: string) => request<{{MODEL_NAME}}>(`${base}/${uuid}`),
  create: (values: {{MODEL_NAME}}Input) => request<{{MODEL_NAME}}>(base, { method: "POST", body: JSON.stringify(values) }),
  update: (uuid: string, values: Partial<{{MODEL_NAME}}Input>) =>
    request<{{MODEL_NAME}}>(`${base}/${uuid}`, { method: "PATCH", body: JSON.stringify(values) }),
  remove: (uuid: string) => request<void>(`${base}/${uuid}`, { method: "DELETE" }),
};
