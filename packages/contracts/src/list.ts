/** Query for every list endpoint: GET /api/<module>?page=1&per_page=100&search=&sort=&order=&active= */
export type ListQuery = {
  page?: number;
  per_page?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  /** Default "all". */
  active?: "all" | "active" | "inactive";
  /** Exact or text filters by public field name, applied by the server list endpoint. */
  filters?: Readonly<Record<string, string>>;
  /**
   * Cursor paging for very large tables (exports, sync, integrations): "first", then the `next_cursor` you got back.
   * No total is counted, and page N costs the same as page 1. Search and the active filter still apply.
   */
  cursor?: string;
  /** Internal repository option: keep the reserved default record on page one. */
  reserved_default?: boolean;
  /** Internal repository option: sort a numeric string field by its numeric value. */
  numeric_sort?: boolean;
};

/** Answer of every list endpoint. */
export type ListResult<T> = { items: T[]; total: number; page: number; per_page: number };

/** Answer of a list endpoint called with `cursor`: the next page's cursor, or null at the end. */
export type ScrollResult<T> = { items: T[]; per_page: number; next_cursor: string | null };
