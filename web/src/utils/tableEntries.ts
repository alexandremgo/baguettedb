/** What a bdb's database holds that can be read as a table, as a list to pick from. */

import type { Value } from "../api/databases";

export interface TableEntry {
  name: string;
  kind: "table" | "view" | "virtual";
}

const KIND_ORDER = { table: 0, view: 1, virtual: 2 };

/** Turns rows of a name and a kind into entries: the tables first, then the views, then the virtual tables, each by
 *  name. A kind that is none of the three counts as a table. */
export function tableEntries(rows: Value[][]): TableEntry[] {
  return rows
    .map((row): TableEntry => {
      const kind = row[1]?.value;
      return { name: String(row[0].value), kind: kind === "view" || kind === "virtual" ? kind : "table" };
    })
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name));
}
