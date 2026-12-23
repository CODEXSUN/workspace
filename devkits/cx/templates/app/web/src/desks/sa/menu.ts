import { Building2Icon, SettingsIcon } from "lucide-react";
import type { DeskConfig } from "../types.ts";

/** Super admin desk (/sa): platform level. */
export const saDesk: DeskConfig = {
  key: "sa",
  title: "Super Admin",
  base: "/sa",
  pages: [
    { label: "Clients", path: "/clients", icon: Building2Icon, section: "Platform" },
    { label: "Settings", path: "/settings", icon: SettingsIcon, section: "Platform" },
  ],
};
