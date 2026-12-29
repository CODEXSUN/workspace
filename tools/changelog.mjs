import { readFileSync } from "node:fs";
import { join } from "node:path";

export const CHANGELOG_PATH = join("assist", "documentation", "CHANGELOG.md");

export function releaseReference(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(String(version));
  if (!match) throw new Error(`Unsupported version format: ${version}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (patch < 1 || patch > 99) throw new Error(`Release patch must be from 1 to 99: ${version}`);
  if (major === 1 && minor === 0) return String(patch);
  if (major === 1) return `${minor}.${patch}`;
  return `${major}.${minor}.${patch}`;
}

export function parseLatestVersionedChangelogEntry(changelogContent) {
  const match = changelogContent.match(
    /^### \[v\s+(\d+)\.(\d+)\.(\d+)\]\s+\d{4}-\d{2}-\d{2}(?:\s+(?:[1-9]|1[0-2]):[0-5]\d\s+(?:am|pm))?\s+-\s+(.+)$/m,
  );

  if (!match) {
    throw new Error(`Could not read latest versioned changelog entry from ${CHANGELOG_PATH}.`);
  }

  const stateStart = changelogContent.indexOf("## Version State");
  const stateHeaderEnd = stateStart < 0 ? -1 : changelogContent.indexOf("\n", stateStart);
  const nextStateHeading = stateHeaderEnd < 0 ? -1 : changelogContent.indexOf("\n## ", stateHeaderEnd + 1);
  const state = stateStart < 0 ? "" : changelogContent.slice(stateHeaderEnd + 1, nextStateHeading < 0 ? changelogContent.length : nextStateHeading + 1);
  const explicitReference = /^Reference:\s*#([\d.]+)\s*$/mu.exec(state)?.[1];
  const expectedReference = releaseReference(`${match[1]}.${match[2]}.${match[3]}`);
  const reference = explicitReference ?? expectedReference;
  const title = match[4]?.trim();

  if (reference !== expectedReference || !title) {
    throw new Error("Latest changelog reference or title is invalid.");
  }

  return {
    reference,
    title,
    version: `${match[1]}.${match[2]}.${match[3]}`,
  };
}

export function readLatestVersionedChangelogEntry(rootDir) {
  const changelogPath = join(rootDir, CHANGELOG_PATH);
  return parseLatestVersionedChangelogEntry(readFileSync(changelogPath, "utf8"));
}

export function formatChangelogCommitSubject(entry) {
  return `#${entry.reference} - ${entry.title}`;
}
