import type { ActivityEntry } from "./activity.ts";
import type { ListQuery, ListResult, ScrollResult } from "./list.ts";
import type { Problem } from "./problem.ts";

/** A failed request. `fields` holds per-field messages from the server (422), ready for a form. */
export class ApiError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;
  readonly code?: string;
  readonly usages?: Array<{ label: string; count: number }>;
  constructor(
    message: string,
    status: number,
    fields: Record<string, string> = {},
    code?: string,
    usages?: Array<{ label: string; count: number }>,
  ) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.code = code;
    this.usages = usages;
  }
}

/** fetch with the session cookie, JSON in and out, one error type. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: init.body
      ? { "content-type": "application/json", accept: "application/json" }
      : { accept: "application/json" },
  });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as
    | (Problem & Record<string, unknown>)
    | null;
  if (!response.ok) {
    const fields = Object.fromEntries(
      (body?.issues ?? []).map((issue) => [String(issue.path[0]), issue.message]),
    );
    const code = typeof body?.code === "string" ? body.code : undefined;
    const usages = Array.isArray(body?.usages)
      ? (body.usages as Array<{ label: string; count: number }>)
      : undefined;
    throw new ApiError(
      body?.title ?? "Something went wrong. Please try again.",
      response.status,
      fields,
      code,
      usages,
    );
  }
  return body as T;
}

const toQuery = (query: ListQuery) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key === "filters") continue;
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  for (const [key, value] of Object.entries(query.filters ?? {}))
    if (value !== "") params.set(`filter_${key}`, value);
  const text = params.toString();
  return text ? `?${text}` : "";
};

/**
 * The typed API of one module, from its path. Same 7 calls for every module:
 *   export const usersApi = resourceClient<User, UserInput>(usersPath);
 */
export function resourceClient<T, Input>(path: string) {
  return {
    list: (query: ListQuery = {}) => request<ListResult<T>>(`${path}${toQuery(query)}`),
    /** Cursor paging for very large tables: call with no cursor first, then with the `next_cursor` you got. */
    scroll: (query: ListQuery = {}) =>
      request<ScrollResult<T>>(`${path}${toQuery({ ...query, cursor: query.cursor || "first" })}`),
    get: (uuid: string) => request<T>(`${path}/${uuid}`),
    create: (values: Input) => request<T>(path, { method: "POST", body: JSON.stringify(values) }),
    update: (uuid: string, values: Partial<Input>) =>
      request<T>(`${path}/${uuid}`, { method: "PATCH", body: JSON.stringify(values) }),
    remove: (uuid: string) => request<void>(`${path}/${uuid}`, { method: "DELETE" }),
    suspend: (uuid: string) => request<T>(`${path}/${uuid}/suspend`, { method: "POST" }),
    history: (uuid: string) => request<ActivityEntry[]>(`${path}/${uuid}/history`),
    restore: (uuid: string, version?: string) =>
      request<T>(`${path}/${uuid}/restore`, {
        method: "POST",
        body: JSON.stringify(version ? { version } : {}),
      }),
  };
}
