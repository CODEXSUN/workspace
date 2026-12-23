import { BoxesIcon } from "lucide-react";
import { generatedEntities } from "../../generated/routes.tsx";
import type { DeskConfig } from "../types.ts";

/** User desk (/app): the app's modules. Generated pages (cx make page) appear here. */
export const userDesk: DeskConfig = {
  key: "user",
  title: "Workspace",
  base: "/app",
  pages: generatedEntities.map((entity) => ({
    label: entity.label,
    path: `/${entity.slug}`,
    icon: BoxesIcon,
    section: "Records",
  })),
};
