export type ChangelogItemInput = {
  kind: "new" | "better" | "repaired";
  title: string;
  text: string;
  picture?: string;
  requested?: { date: string; text: string };
};

export type ChangelogEntryInput = {
  version?: string;
  date?: string;
  period?: { from: string; to: string };
  approved: boolean;
  databaseUpdate: { needed: boolean; text: string; backup: string };
  items: readonly ChangelogItemInput[];
};

export type ChangelogViewItem = {
  kind: ChangelogItemInput["kind"];
  title: string;
  text: string;
  picture?: string;
  requested?: { date: string; text: string };
};

export type ChangelogViewEntry = {
  version?: string;
  date?: string;
  period?: { from: string; to: string };
  databaseUpdate: { needed: boolean; text: string; backup: string };
  items: ChangelogViewItem[];
};
