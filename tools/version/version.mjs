import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { bumpNextVersion, describeBump } from "../version-bump.mjs";
import { acquireReleaseLock } from "../release-lock.mjs";

const root = process.cwd();
const packageJsonPath = path.join(root, "package.json");
const changelogPath = path.join(root, "assist", "documentation", "CHANGELOG.md");
const [, , command, ...args] = process.argv;

if (!command || command === "show") {
  const pkg = JSON.parse(await readFile(packageJsonPath, "utf8"));
  console.log(`CODEXSUN version ${pkg.version}`);
  process.exit(0);
}

if (command === "append") {
  const entryOptions = {
    databaseUpdate: readArg("--database-update") ?? "No",
    note: readArg("--note") ?? "Updated foundation work.",
    title: readArg("--title") ?? "Foundation progress",
  };
  const dryRun = args.includes("--dry-run");
  const yes = args.includes("--yes");
  if (dryRun && yes) throw new Error("Choose either --yes or --dry-run.");
  const preview = await buildChangelogAppend(entryOptions);
  if (dryRun) printChangelogDryRun(preview);
  else if (yes || (await approveWrite(() => printChangelogDryRun(preview)))) {
    const unlock = acquireReleaseLock(root, "changelog append");
    try {
      const current = await buildChangelogAppend(entryOptions);
      await writeFile(changelogPath, current.content);
      console.log(`Appended changelog entry under ${current.sectionHeader}`);
    } finally { unlock(); }
  } else console.log("Cancelled. No files changed.");
  process.exit(0);
}

if (command === "bump") {
  const explicitVersion = readArg("--version");
  const title = readArg("--title") ?? "Version update";
  const databaseUpdate = readArg("--database-update") ?? "No";
  const migration = readArg("--migration");
  const existingData = readArg("--existing-data");
  const dryRun = args.includes("--dry-run");
  const yes = args.includes("--yes");
  if (dryRun && yes) throw new Error("Choose either --yes or --dry-run.");
  if (!explicitVersion) {
    const runBump = () =>
      bumpNextVersion(root, title, {
        databaseUpdate: databaseUpdate.toLowerCase() === "yes",
        migration,
        existingData,
      });
    if (dryRun) printBumpDryRun(describeBump(root, title));
    else if (yes || (await approveWrite(() => printBumpDryRun(describeBump(root, title))))) {
      const result = runBump();
      console.log(`Version set to ${result.nextVersion}`);
    } else console.log("Cancelled. No files changed.");
    process.exit(0);
  }
  const applyExplicit = async () => {
    const current = JSON.parse(await readFile(packageJsonPath, "utf8"));
    current.version = explicitVersion;
    await writeFile(packageJsonPath, `${JSON.stringify(current, null, 2)}\n`);
    await setVersionState(explicitVersion);
    await appendChangelogEntry({
      databaseUpdate,
      note: `Bumped workspace version to ${explicitVersion}.`,
      title,
    });
    console.log(`Version set to ${explicitVersion}`);
  };
  if (dryRun)
    console.log(
      `Dry run: would set package.json and changelog version state to ${explicitVersion}; no files changed.`,
    );
  else if (
    yes ||
    (await approveWrite(() =>
      console.log(
        `Dry run: would set package.json and changelog version state to ${explicitVersion}; no files changed.`,
      ),
    ))
  ) {
    const unlock = acquireReleaseLock(root, "explicit version update");
    try { await applyExplicit(); } finally { unlock(); }
  } else console.log("Cancelled. No files changed.");
  process.exit(0);
}

console.error(`Unknown version command: ${command}`);
process.exit(1);

function readArg(name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

async function setVersionState(version) {
  const changelog = await readFile(changelogPath, "utf8");
  const updated = changelog
    .replace(/Current version: .*/u, `Current version: ${version}`)
    .replace(/Release tag: .*/u, `Release tag: v-${version}`)
    .replace(/Changelog label: .*/u, `Changelog label: v ${version}`);

  await writeFile(changelogPath, updated);
}

async function appendChangelogEntry({ databaseUpdate, note, title }) {
  const preview = await buildChangelogAppend({ databaseUpdate, note, title });
  await writeFile(changelogPath, preview.content);
  console.log(`Appended changelog entry under ${preview.sectionHeader}`);
}

async function buildChangelogAppend({ databaseUpdate, note, title }) {
  const pkg = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const version = pkg.version;
  const changelog = await readFile(changelogPath, "utf8");
  const sectionHeader = `## v-${version}`;
  const timestamp = new Date()
    .toLocaleString("en-IN", {
      day: "2-digit",
      hour: "numeric",
      hour12: true,
      minute: "2-digit",
      month: "2-digit",
      timeZone: "Asia/Kolkata",
      year: "numeric",
    })
    .replace(",", "")
    .replace("AM", "am")
    .replace("PM", "pm");
  const entry = [
    `### [v ${version}] ${timestamp} - ${title}`,
    "",
    "#### Database Changes",
    "",
    `- Database update: ${databaseUpdate}.`,
    "",
    "#### App Codebase Changes",
    "",
    `- ${note}`,
    "",
  ].join("\n");

  if (changelog.includes(sectionHeader)) {
    return {
      content: changelog.replace(sectionHeader, `${sectionHeader}\n\n${entry}`),
      entry,
      sectionHeader,
    };
  }

  const markerIndex = changelog.indexOf("## v-");
  const insertAt = markerIndex === -1 ? changelog.length : markerIndex;
  const updated = `${changelog.slice(0, insertAt)}${sectionHeader}\n\n${entry}\n${changelog.slice(insertAt)}`;
  return { content: updated, entry, sectionHeader };
}

function printChangelogDryRun(preview) {
  console.log(`\nDry run: would update ${path.relative(root, changelogPath)}:`);
  console.log(preview.entry);
  console.log("No files changed.\n");
}

function printBumpDryRun(plan) {
  console.log(`\nDry run: version ${plan.currentVersion} -> ${plan.nextVersion}`);
  for (const file of plan.packageFiles)
    console.log(`  ${file.file}: version ${file.currentVersion} -> ${file.nextVersion}`);
  console.log(
    `  ${plan.changelogFile}: update version state and prepend ${plan.nextVersion} entry`,
  );
  console.log("No files changed.\n");
}

async function approveWrite(printDryRun) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const first = (await rl.question("Dry run first? (Y/n): ")).trim() || "Y";
    if (!/^(?:n|no)$/iu.test(first)) printDryRun();
    const apply = (await rl.question("Apply now? (y/N): ")).trim() || "N";
    return /^(?:y|yes)$/iu.test(apply);
  } finally {
    rl.close();
  }
}
