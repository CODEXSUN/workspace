/** Query for every list endpoint: GET /api/<module>?page=1&per_page=100&search=&sort=&order=&active= */
export type ListQuery = {
  page?: number;
  per_page?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  /** Default "all". */
  active?: "all" | "active" | "inactive";
};

/** Answer of every list endpoint. */
export type ListResult<T> = { items: T[]; total: number; page: number; per_page: number };
