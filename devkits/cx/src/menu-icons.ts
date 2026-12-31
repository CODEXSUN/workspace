const RESERVED_MENU_ICONS = [
  "LayoutDashboardIcon",
  "Settings2Icon",
  "DatabaseIcon",
  "FolderTreeIcon",
  "MapPinnedIcon",
  "ContactRoundIcon",
  "PackageIcon",
  "BoxesIcon",
  "WalletCardsIcon",
] as const;

const LOCATION_MENU_ICONS: Record<string, string> = {
  country: "GlobeIcon",
  state: "MapIcon",
  district: "LandmarkIcon",
  city: "Building2Icon",
  pincode: "MailIcon",
};

const FALLBACK_MENU_ICONS = [
  "UsersIcon",
  "BuildingIcon",
  "FileTextIcon",
  "TruckIcon",
  "StoreIcon",
  "BriefcaseBusinessIcon",
  "FolderIcon",
  "TagIcon",
  "ReceiptTextIcon",
  "CalendarDaysIcon",
  "HouseIcon",
  "ShieldIcon",
  "CreditCardIcon",
  "ChartColumnIcon",
  "CircleUserRoundIcon",
  "PlaneIcon",
  "WrenchIcon",
  "Layers3Icon",
  "ClipboardListIcon",
  "ShoppingBagIcon",
  "CircleDollarSignIcon",
  "FactoryIcon",
  "BoxIcon",
] as const;

export function assertUniqueMenuIconNames(names: readonly string[]) {
  const seen = new Set<string>();
  for (const name of names) {
    if (!name.trim()) throw new Error("Generated menu icons must not be empty.");
    if (seen.has(name)) throw new Error(`Generated menu icon '${name}' is used more than once.`);
    seen.add(name);
  }
}

/** Assigns each generated page a stable, app-unique icon name. */
export function menuIconNames(slugs: readonly string[]): Record<string, string> {
  const used = new Set<string>(RESERVED_MENU_ICONS);
  const assigned: Record<string, string> = {};
  for (const slug of slugs) {
    const icon = LOCATION_MENU_ICONS[slug];
    if (!icon) continue;
    if (used.has(icon)) throw new Error(`Generated menu icon '${icon}' is used more than once.`);
    assigned[slug] = icon;
    used.add(icon);
  }
  for (const slug of slugs) {
    if (assigned[slug]) continue;
    const icon = FALLBACK_MENU_ICONS.find((candidate) => !used.has(candidate));
    if (!icon) throw new Error(`No unique generated menu icon remains for '${slug}'.`);
    assigned[slug] = icon;
    used.add(icon);
  }
  assertUniqueMenuIconNames([...RESERVED_MENU_ICONS, ...Object.values(assigned)]);
  return assigned;
}
