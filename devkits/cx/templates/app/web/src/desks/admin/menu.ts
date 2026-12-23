import { BoxesIcon, DatabaseIcon } from "lucide-react";
import { entitiesForDesk } from "../../generated/routes.tsx";
import type { DeskConfig } from "../types.ts";

/** Company admin desk (/admin). */
export const adminDesk: DeskConfig = {
  key: "admin",
  title: "Admin",
  base: "/admin",
  pages: [
    // Modules made with: cx make module <app> <module> --desk admin
    ...entitiesForDesk("admin").map((entity) => ({
      label: entity.label,
      path: `/${entity.slug}`,
      icon: BoxesIcon,
      section: "Company",
    })),
    { label: "Masters", path: "/masters", icon: DatabaseIcon, section: "Company" },
  ],
};
