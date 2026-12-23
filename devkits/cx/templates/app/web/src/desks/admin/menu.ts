import { DatabaseIcon, SettingsIcon, UsersIcon } from "lucide-react";
import type { DeskConfig } from "../types.ts";

/** Company admin desk (/admin). */
export const adminDesk: DeskConfig = {
  key: "admin",
  title: "Admin",
  base: "/admin",
  pages: [
    { label: "Users", path: "/users", icon: UsersIcon, section: "Company" },
    { label: "Masters", path: "/masters", icon: DatabaseIcon, section: "Company" },
    { label: "Settings", path: "/settings", icon: SettingsIcon, section: "Company" },
  ],
};
