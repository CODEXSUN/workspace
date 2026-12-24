import { fail, slug } from "./core/text.ts";
import type { FormTab } from "./core/types.ts";

/** Parse and validate the tab layout against the module's form fields. */
export function parseFormTabs(input: string, fields: readonly string[]): FormTab[] {
  const known = new Set([...fields, "is_active"]);
  const used = new Set<string>();
  const ids = new Set<string>();
  return input.split(";").map((part) => {
    const colon = part.indexOf(":");
    const label = part.slice(0, colon).trim();
    if (colon < 1 || !label)
      fail("Each tab must have a label and fields, such as Request:client,received_on.");
    const id = slug(label);
    if (ids.has(id) || id === "__general" || id === "general")
      fail(`Duplicate or reserved tab label: ${label}`);
    ids.add(id);
    const names = part
      .slice(colon + 1)
      .split(",")
      .map((name) => name.trim());
    for (const name of names) {
      if (!known.has(name)) fail(`Unknown tab field: ${name}`);
      if (used.has(name)) fail(`Field appears in more than one tab: ${name}`);
      used.add(name);
    }
    return { id, label, fields: names };
  });
}
