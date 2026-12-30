import {
  ENTITY_LIST_PAGE_SIZES,
  normalizeEntityListRemoteQuery,
  type EntityListColumn,
  type EntityListPageSize,
  type EntityListRemoteQuery,
} from "@codexsun/ui/web";

export type RouteSearch = Record<string, unknown>;

const text = (value: unknown) => typeof value === "string" ? value : "";

/** Every list control is parsed from the router search object, never from component state. */
export function listQueryFromSearch(search: RouteSearch): EntityListRemoteQuery {
  const rawSort = text(search.sort);
  const split = rawSort.lastIndexOf(":");
  const direction = rawSort.slice(split + 1);
  const pageSize = Number(search.perPage);
  const filters = Object.fromEntries(
    Object.entries(search)
      .filter(([key, value]) => key.startsWith("filter.") && typeof value === "string" && value)
      .map(([key, value]) => [key.slice(7), String(value)]),
  );
  return normalizeEntityListRemoteQuery({
    page: Math.max(0, Number(search.page || 1) - 1),
    pageSize: ENTITY_LIST_PAGE_SIZES.includes(pageSize as EntityListPageSize)
      ? pageSize as EntityListPageSize
      : 100,
    search: text(search.search),
    sort: split > 0 && (direction === "asc" || direction === "desc")
      ? { id: rawSort.slice(0, split), direction }
      : null,
    filters,
    filterId: text(search.filter) || null,
  });
}

/** Writes list state into the address while retaining unrelated route state, such as a tab. */
export function listSearchFromQuery(current: RouteSearch, query: EntityListRemoteQuery): RouteSearch {
  const next = Object.fromEntries(
    Object.entries(current).filter(([key]) =>
      !["page", "perPage", "search", "sort", "filter"].includes(key) && !key.startsWith("filter."),
    ),
  );
  if (query.page > 0) next.page = String(query.page + 1);
  if (query.pageSize !== 100) next.perPage = String(query.pageSize);
  if (query.search) next.search = query.search;
  if (query.sort) next.sort = `${query.sort.id}:${query.sort.direction}`;
  if (query.filterId) next.filter = query.filterId;
  for (const [key, value] of Object.entries(query.filters))
    if (value) next[`filter.${key}`] = value;
  return next;
}

/** Client processing for the generator's bounded API list (500 rows), keeping all controls URL-driven. */
export function selectListPage<T>(
  records: readonly T[],
  columns: readonly EntityListColumn<T>[],
  query: EntityListRemoteQuery,
) {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const matches = (record: T) => {
    const active = (record as { is_active?: unknown }).is_active;
    if (query.filterId === "active" && active === false) return false;
    if (query.filterId === "inactive" && active !== false) return false;
    const values = columns.map((column) => String(column.value(record) ?? ""));
    if (query.search && !values.some((value) => value.toLocaleLowerCase().includes(query.search.toLocaleLowerCase())))
      return false;
    return Object.entries(query.filters).every(([id, filter]) => {
      const column = columns.find((item) => item.id === id);
      const value = column ? String(column.value(record) ?? "") : "";
      return column?.type === "master" || column?.filterType === "master"
        ? value.toLocaleLowerCase() === filter.toLocaleLowerCase()
        : value.toLocaleLowerCase().includes(filter.toLocaleLowerCase());
    });
  };
  const filtered = records.filter(matches);
  if (query.sort) {
    const column = columns.find((item) => item.id === query.sort?.id);
    if (column) filtered.sort((a, b) => {
      const result = collator.compare(String(column.value(a) ?? ""), String(column.value(b) ?? ""));
      return query.sort?.direction === "desc" ? -result : result;
    });
  }
  const start = query.page * query.pageSize;
  return { items: filtered.slice(start, start + query.pageSize), total: filtered.length };
}
