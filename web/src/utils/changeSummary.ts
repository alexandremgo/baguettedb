/** Describes a recorded change in words, from the rows and the statements that it wrote. The change log knows what
 *  changed, not which action made the change, so a summary cannot name the action. */

import type { ChangeBatch, ChangeEntry } from "../api/changes";
import { cutValueText, isCutValue } from "./textDiff";

/**
 * Tells whether two recorded values are the same.
 *
 * A list or an object and the text of that JSON are the same value: the change log can record a value stored from a
 * JSON function as a list on one side and as text on the other.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (JSON.stringify(a) === JSON.stringify(b)) return true;
  const [text, json] = typeof a === "string" ? [a, b] : [b, a];
  if (typeof text !== "string" || json === null || typeof json !== "object") return false;
  try {
    return JSON.stringify(JSON.parse(text)) === JSON.stringify(json);
  } catch {
    return false;
  }
}

/**
 * The columns an update changed: those that have a diff, and those whose value is not the same before and after.
 *
 * A column with a diff is checked first, because its two values can look the same: each is a cut value with only
 * the length of the text, and an edit can leave the length unchanged.
 */
export function changedColumns(entry: ChangeEntry): string[] {
  const before = entry.old_values ?? {};
  const after = entry.new_values ?? {};
  const columns = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return columns.filter(
    (column) => entry.text_diffs?.[column] !== undefined || !sameValue(before[column], after[column]),
  );
}

function rows(count: number): string {
  return count === 1 ? "1 row" : `${count} rows`;
}

/** Describes what a statement did to the schema. The sentence starts with a lowercase letter, so it can follow
 *  another one. */
function schemaChange(entry: ChangeEntry): string {
  const kind = (entry.object_type ?? "object").toLowerCase();
  const name = entry.object_name ?? "";
  const meta = entry.ddl_metadata ?? {};
  switch (entry.ddl_subtype) {
    case "AddColumn":
      return `added column ${meta.ColumnName} to ${name}`;
    case "DropColumn":
      return `dropped column ${meta.ColumnName} from ${name}`;
    case "RenameColumn":
      return `renamed column ${meta.ColumnName} to ${meta.NewColumnName} in ${name}`;
    case "RenameTo":
      return `renamed table ${name} to ${meta.NewTableName}`;
  }
  switch (entry.operation) {
    case "CREATE":
      return `created ${kind} ${name}`;
    case "DROP":
      return `dropped ${kind} ${name}`;
    default:
      return `changed ${kind} ${name}`;
  }
}

/** Describes the rows that one kind of operation wrote to one table. The sentence starts with a lowercase letter,
 *  so it can follow another one. */
function rowChange(operation: string, table: string, entries: ChangeEntry[]): string {
  switch (operation) {
    case "INSERT":
      return `added ${rows(entries.length)} to ${table}`;
    case "DELETE":
      return `deleted ${rows(entries.length)} from ${table}`;
    default: {
      const columns = [...new Set(entries.flatMap(changedColumns))];
      const detail = columns.length > 0 && columns.length <= 3 ? `: ${columns.join(", ")}` : "";
      return `updated ${rows(entries.length)} in ${table}${detail}`;
    }
  }
}

/** The maximum number of parts that a summary names. When a change has more, the summary says how many more. */
const maxParts = 3;

/**
 * Summarizes a batch in one line:
 * - its schema changes come first;
 * - then its row changes, grouped by table and by operation, in the order they happened;
 * - an update names the columns that it changed, when there are few of them.
 */
export function summarizeBatch(batch: ChangeBatch): string {
  // The entries of a batch come newest first. They are reversed to read in the order they happened.
  const entries = [...batch.entries].reverse();
  const parts = entries.filter((entry) => entry.kind === "DDL").map(schemaChange);

  const groups = new Map<string, { operation: string; table: string; entries: ChangeEntry[] }>();
  for (const entry of entries) {
    if (entry.kind !== "DML") continue;
    const table = entry.table_name ?? "";
    const key = `${entry.operation} ${table}`;
    const group = groups.get(key) ?? { operation: entry.operation, table, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    parts.push(rowChange(group.operation, group.table, group.entries));
  }

  if (parts.length === 0) return "No recorded change";
  const shown = parts.slice(0, maxParts).join(", ");
  const more = parts.length > maxParts ? `, and ${parts.length - maxParts} more` : "";
  return shown.charAt(0).toUpperCase() + shown.slice(1) + more;
}

/**
 * Returns a recorded value as text:
 * - a text is returned as it is;
 * - a cut text is its excerpt;
 * - a list or an object is its JSON.
 *
 * Null and a missing value give an empty string, so the caller can show its own placeholder.
 */
export function changeValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (isCutValue(value)) return cutValueText(value);
  return typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Joins the batches of several pages into one list. A batch that is larger than a page comes in pieces, one after
 *  the other, with the same batch id: the pieces are merged into one batch. */
export function joinBatches(pages: ChangeBatch[][]): ChangeBatch[] {
  const joined: ChangeBatch[] = [];
  for (const batch of pages.flat()) {
    const last = joined[joined.length - 1];
    if (last && last.batch_id === batch.batch_id) {
      joined[joined.length - 1] = { ...last, entries: [...last.entries, ...batch.entries] };
    } else {
      joined.push(batch);
    }
  }
  return joined;
}
