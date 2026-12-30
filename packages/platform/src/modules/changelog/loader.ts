import { sql, uid, type Database } from "@codexsun/framework";
import type { ChangelogEntryInput } from "./types.ts";

const datePattern = /^(\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2}) (am|pm)$/iu;
const versionPattern = /^\d+\.\d+\.\d+$/u;
const picturePattern = /^[a-z0-9][a-z0-9_.-]*\.(?:png|jpe?g|webp)$/iu;

function sqlDateTime(value: string | undefined) {
  if (!value) return null;
  const match = datePattern.exec(value);
  if (!match) throw new Error("Changelog release date must include a date and time.");
  let hour = Number(match[2]);
  if (match[4]?.toLowerCase() === "pm" && hour !== 12) hour += 12;
  if (match[4]?.toLowerCase() === "am" && hour === 12) hour = 0;
  return `${match[1]} ${String(hour).padStart(2, "0")}:${match[3]}:00`;
}

function validateEntry(entry: ChangelogEntryInput) {
  if (entry.version ? !versionPattern.test(entry.version) : !entry.period) {
    throw new Error("Changelog entry needs a version or a date period.");
  }
  if (!entry.databaseUpdate || typeof entry.databaseUpdate.needed !== "boolean") {
    throw new Error("Changelog database update needs a yes/no value.");
  }
  if (!entry.databaseUpdate.text.trim() || !entry.databaseUpdate.backup.trim()) {
    throw new Error("Changelog database text and backup text are required.");
  }
  if (!Array.isArray(entry.items) || entry.items.length > 5) {
    throw new Error("Changelog entries may contain up to five items.");
  }
  for (const item of entry.items) {
    if (!item.title.trim() || !item.text.trim()) throw new Error("Changelog item text is required.");
    if (item.picture && !picturePattern.test(item.picture)) {
      throw new Error("Changelog pictures must use a local file name.");
    }
    if (item.requested && (!item.requested.date.trim() || !item.requested.text.trim())) {
      throw new Error("Requested changelog items need a date and text.");
    }
  }
  sqlDateTime(entry.date);
}

/** Imports approved release entries once. Existing versions and their items are never edited. */
export async function loadApprovedChangelogEntries(
  db: Database,
  entries: readonly ChangelogEntryInput[],
): Promise<number> {
  let loaded = 0;
  for (const entry of entries) {
    if (!entry.approved) continue;
    validateEntry(entry);
    await db.transaction().execute(async (trx) => {
      const result = await sql`
        insert ignore into cx_changelog_versions
          (uuid, version, period_from, period_to, released_at, database_update, database_text, backup_made, approved_at)
        values
          (${uid()}, ${entry.version ?? null}, ${entry.period?.from ?? null}, ${entry.period?.to ?? null},
           ${sqlDateTime(entry.date)}, ${entry.databaseUpdate.needed}, ${entry.databaseUpdate.text},
           ${entry.databaseUpdate.backup}, CURRENT_TIMESTAMP)
      `.execute(trx);
      const versionId = Number(result.insertId ?? 0);
      if (!versionId) return;
      for (const [sortOrder, item] of entry.items.entries()) {
        await sql`
          insert into cx_changelog_items
            (uuid, changelog_version_id, kind, title, text, picture_file, requested_on, requested_text, sort_order)
          values
            (${uid()}, ${versionId}, ${item.kind}, ${item.title}, ${item.text}, ${item.picture ?? null},
             ${item.requested?.date ?? null}, ${item.requested?.text ?? null}, ${sortOrder})
        `.execute(trx);
      }
      loaded += 1;
    });
  }
  return loaded;
}
