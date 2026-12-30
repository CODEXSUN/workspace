import { basename } from "node:path";

export function parseTaskChange(path, content) {
  const name = basename(path);
  const task = /^T(\d+)\.md$/u.exec(name)?.[1];
  if (!task) throw new Error(`${path}: file name must be T<n>.md.`);
  const title = /^Title:\s*(.+?)\s*$/mu.exec(content)?.[1]?.trim();
  const database = /^Database:\s*(Yes|No)\s*$/imu.exec(content)?.[1]?.toLowerCase();
  const migration = /^Migration:\s*(.+?)\s*$/imu.exec(content)?.[1]?.trim() ?? null;
  const existingData = /^Existing data:\s*(.+?)\s*$/imu.exec(content)?.[1]?.trim() ?? null;
  const pointStart = /^Points:\s*$/imu.exec(content);
  const points = pointStart
    ? content
        .slice(pointStart.index + pointStart[0].length)
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => /^[-*]\s+\S/u.test(line))
        .map((line) => line.replace(/^[-*]\s+/u, ""))
    : [];
  if (!title) throw new Error(`${path}: add a non-empty 'Title: ...' line.`);
  if (!database) throw new Error(`${path}: add 'Database: Yes' or 'Database: No'.`);
  if (database === "yes" && (!migration || !existingData))
    throw new Error(`${path}: Database: Yes also requires Migration and Existing data lines.`);
  if (points.length === 0) throw new Error(`${path}: add at least one bullet under 'Points:'.`);
  return { task: `T${task}`, title, database, migration, existingData, points };
}

export function taskChangePaths(paths) {
  return paths
    .filter((path) => /^assist\/changes\/T\d+\.md$/u.test(path.replaceAll("\\", "/")))
    .sort();
}
