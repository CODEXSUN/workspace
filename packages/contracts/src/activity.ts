/** One line of history (cx_activity). Written by the server on every change; never edited. */
export type ActivityAction = "create" | "update" | "delete" | "restore" | "open" | "file-delete";

export type ActivityEntry = {
  uuid: string;
  table: string;
  record_uuid: string;
  action: ActivityAction;
  /** Only what changed: { field: [before, after] }. */
  changes: Record<string, [unknown, unknown]>;
  /** uuid and name of who did it (null = system). */
  by: string | null;
  by_name: string | null;
  at: string;
};
