import type { LucideIcon } from "lucide-react";

export type DeskKey = "sa" | "admin" | "user";

/** One menu page inside a desk. `path` is relative to the desk base ("" = overview). */
export type DeskPage = { label: string; path: string; icon: LucideIcon; section: string };

export type DeskConfig = {
  key: DeskKey;
  /** Shown in the top menu and breadcrumbs. */
  title: string;
  /** URL prefix: "/sa", "/admin" or "" for the user desk. */
  base: string;
  pages: DeskPage[];
};
