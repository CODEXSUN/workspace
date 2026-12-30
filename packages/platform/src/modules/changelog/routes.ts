import { type Database, type FastifyInstance, sql } from "@codexsun/framework";
import { requireUser } from "../../auth/guard.ts";
import type { ChangelogViewEntry, ChangelogViewItem } from "./types.ts";

type VersionRow = {
  id: number;
  version: string | null;
  period_from: string | null;
  period_to: string | null;
  released_at: string | null;
  database_update: number | boolean;
  database_text: string;
  backup_made: string;
};

type ItemRow = {
  changelog_version_id: number;
  kind: ChangelogViewItem["kind"];
  title: string;
  text: string;
  picture_file: string | null;
  requested_on: string | null;
  requested_text: string | null;
  sort_order: number;
};

function dateForView(value: string | null) {
  if (!value) return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/u.exec(value);
  if (!match) return value;
  const hour = Number(match[2]);
  const suffix = hour >= 12 ? "pm" : "am";
  const displayHour = hour % 12 || 12;
  return `${match[1]} ${displayHour}:${match[3]} ${suffix}`;
}

/** Read-only changelog API. Every signed-in user can read approved releases. */
export function registerChangelogRoutes(app: FastifyInstance, db: Database) {
  app.get(
    "/api/changelog",
    { preHandler: requireUser(db) },
    async (): Promise<ChangelogViewEntry[]> => {
      const versions = await db
        .selectFrom("cx_changelog_versions")
        .selectAll()
        .where("approved_at", "is not", null)
        .orderBy(sql`coalesce(released_at, period_to)`, "desc")
        .orderBy("version", "desc")
        .execute() as VersionRow[];
      if (!versions.length) return [];
      const items = await db
        .selectFrom("cx_changelog_items")
        .selectAll()
        .where("changelog_version_id", "in", versions.map((version) => version.id))
        .orderBy("sort_order", "asc")
        .execute() as ItemRow[];
      const itemsByVersion = new Map<number, ItemRow[]>();
      for (const item of items) {
        const list = itemsByVersion.get(item.changelog_version_id) ?? [];
        list.push(item);
        itemsByVersion.set(item.changelog_version_id, list);
      }
      return versions.map((version) => ({
        ...(version.version ? { version: version.version } : {}),
        ...(version.released_at ? { date: dateForView(version.released_at) } : {}),
        ...(version.period_from && version.period_to
          ? { period: { from: version.period_from, to: version.period_to } }
          : {}),
        databaseUpdate: {
          needed: Boolean(version.database_update),
          text: version.database_text,
          backup: version.backup_made,
        },
        items: (itemsByVersion.get(version.id) ?? []).map((item) => ({
          kind: item.kind,
          title: item.title,
          text: item.text,
          ...(item.picture_file ? { picture: item.picture_file } : {}),
          ...(item.requested_on && item.requested_text
            ? { requested: { date: item.requested_on, text: item.requested_text } }
            : {}),
        })),
      }));
    },
  );
}
