/** Puts a recorded change into words: what a save did, read from the rows and statements it wrote. The change log
 *  does not know which action made a change, only what changed. */

import type { ChangeBatch, ChangeEntry } from "../api/changes";
import { cutValueText, isCutValue } from "./textDiff";

/** Whether two recorded values are the same. A value stored from a JSON function is recorded as a list or an
 *  object on one side and as the text holding that JSON on the other: those are one value. */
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

/** What a statement did to the schema, as a sentence without its capital. */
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

/** What the rows written to one table by one kind of operation amount to, as a sentence without its capital. */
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

/** The most parts of a change a summary names before it says there is more. */
const maxParts = 3;

/**
 * Sums up a batch in one line: its schema changes first, then its row changes grouped by table and by what was done
 * to the rows, in the order they happened. An update names the columns it changed when they are few.
 */
export function summarizeBatch(batch: ChangeBatch): string {
  // The log lists a batch's entries newest first.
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

/** Writes a recorded value as text: text as it is, a cut text as its passage, a list or an object as JSON. Null
 *  and a missing value give an empty string, for the caller to show its own placeholder. */
export function changeValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (isCutValue(value)) return cutValueText(value);
  return typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Joins the batches of consecutive pages: a batch larger than a page comes in pieces, one after the other, under
 *  the same batch id. */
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
