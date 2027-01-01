/** Changes API: a bdb's change log, page by page, and the calls that reverse a change. */

import { ApiError, get, post } from "./client";
import type { DataLoss, QueryResult } from "./databases";

/**
 * A text that the list does not send whole. It always has the length of the text. It has an excerpt too, except
 * when the entry has a diff for this column in `text_diffs`.
 */
export interface CutValue {
  truncated: true;
  /** The length of the whole text, in characters. */
  length: number;
  /** A part of the text: around the first change for an update, the start of the text otherwise. */
  excerpt?: string;
  /** The position of the first character of the excerpt in the text. It starts at 1. */
  excerpt_start?: number;
}

/** One line of a diff: a line that is unchanged, removed from the old text, or added in the new text. */
export interface DiffLine {
  kind: "same" | "removed" | "added";
  text: string;
}

/** One hunk of a diff: the lines that changed, with a few unchanged lines before and after them. Two changes close
 *  to each other are in the same hunk. */
export interface DiffHunk {
  /** The line numbers (starting at 1) where the hunk begins in the old and in the new text. */
  old_start: number;
  new_start: number;
  lines: DiffLine[];
}

/** The diff between the old and the new text of a column. It only has the hunks, not the unchanged lines far from
 *  a change. */
export interface TextDiff {
  /** The total number of lines of the old and of the new text. */
  old_lines: number;
  new_lines: number;
  hunks: DiffHunk[];
}

/**
 * One recorded change: a row written (DML) or a statement that changed the schema (DDL).
 *
 * The list reduces the values of a row to what changed:
 * - an update only has the columns that changed;
 * - a text of several lines that an update changed has its diff in `text_diffs`, and its old and new values are
 *   each a CutValue with only the length;
 * - any other text that is too long is a CutValue with an excerpt.
 */
export interface ChangeEntry {
  id: number;
  batch_id: string;
  kind: "DML" | "DDL";
  /** INSERT, UPDATE or DELETE for a row; CREATE, DROP or ALTER for the schema. */
  operation: string;
  /** Where the entry comes from: a direct change, or what an undo, a redo or a revert wrote. */
  origin: "change" | "undo" | "redo" | "revert";
  changed_by: string;
  changed_at: string;
  table_name?: string;
  row_id?: string;
  /** The row before the change; absent for an insert. */
  old_values?: Record<string, unknown>;
  /** The row after the change; absent for a delete. */
  new_values?: Record<string, unknown>;
  /** For each text column that has a diff, the diff between its old and new text. */
  text_diffs?: Record<string, TextDiff>;
  /** TABLE, INDEX, VIEW or TRIGGER. */
  object_type?: string;
  object_name?: string;
  /** For an ALTER TABLE: AddColumn, DropColumn, RenameColumn or RenameTo. */
  ddl_subtype?: string;
  ddl_statement?: string;
  ddl_metadata?: { ColumnName?: string; NewColumnName?: string; NewTableName?: string } | null;
  /** What a drop lost for good. It is absent when an undo can restore every row. */
  data_loss?: DataLoss;
}

/** The entries that one request wrote: one save, one run of an action, or one statement. */
export interface ChangeBatch {
  batch_id: string;
  kind: "DML" | "DDL";
  origin: ChangeEntry["origin"];
  changed_by: string;
  changed_at: string;
  entries: ChangeEntry[];
}

export interface ChangesPage {
  batches: ChangeBatch[];
  /** The value to pass as `before` to get the next page. It is absent on the last page. */
  next_before?: number;
}

/** What the server answers when it refuses an undo, a redo or a revert. */
export interface ChangeConflict {
  reason: string;
  resolution_hints?: string[];
  /** The newer changes that block this one. */
  blocked_by?: { id: number; batch_id: string }[];
  /** When the conflict is a value of a row that changed, that value. */
  changed_value?: ChangedValue;
}

/**
 * The value of a row that stops an undo, a redo or a revert: the row no longer has the value that the change wrote.
 *
 * `expected` is the value that the change wrote and `current` the value that the row has now. Both are text, and a
 * long text is cut to an excerpt around the place where the two start to differ.
 */
export interface ChangedValue {
  table_name: string;
  row_id: string;
  column: string;
  expected: string;
  current: string;
}

const base = (bdbId: string) => `/api/databases/v1/bdbs/${bdbId}/database/changes`;

/** Reads one page of the change log, newest first. With `before`, the page has the entries older than that id.
 *  Without it, the page has the latest entries. */
export function listChanges(bdbId: string, limit: number, before?: number): Promise<ChangesPage> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (before !== undefined) query.set("before", String(before));
  return get<ChangesPage>(`${base(bdbId)}?${query}`);
}

/** The maximum number of pages read to get one change whole. A change larger than that is returned in part. */
const wholeChangeMaxPages = 20;

/**
 * Reads one change by its batch id, and returns its entries with all their values whole. The list only has the
 * reduced values, so this is how a reader gets the full text of a long value.
 *
 * A change larger than a page comes in several pages, which are read one after the other.
 */
export async function getWholeChange(bdbId: string, batchId: string): Promise<ChangeEntry[]> {
  const entries: ChangeEntry[] = [];
  let before: number | undefined;
  for (let page = 0; page < wholeChangeMaxPages; page++) {
    const query = new URLSearchParams({ batch_id: batchId, limit: "100" });
    if (before !== undefined) query.set("before", String(before));
    const result = await get<ChangesPage>(`${base(bdbId)}?${query}`);
    entries.push(...result.batches.flatMap((batch) => batch.entries));
    if (result.next_before === undefined) break;
    before = result.next_before;
  }
  return entries;
}

/**
 * Reverts every entry of the given batch (for example one formula run). The revert is itself a new batch.
 *
 * The server refuses a revert, an undo or a redo that drops more rows than can be restored (see `dataLossOf`), unless
 * `confirmDataLoss` accepts it.
 */
export function revertChangeBatch(bdbId: string, batchId: string, confirmDataLoss = false): Promise<QueryResult> {
  return post<QueryResult>(`${base(bdbId)}/batch/${encodeURIComponent(batchId)}/revert`, {
    confirm_data_loss: confirmDataLoss,
  });
}

/** Undoes the caller's own last change. */
export function undoLastChange(bdbId: string, confirmDataLoss: boolean): Promise<QueryResult> {
  return post<QueryResult>(`${base(bdbId)}/undo`, { confirm_data_loss: confirmDataLoss });
}

/** Redoes the change the caller last undid. */
export function redoLastChange(bdbId: string, confirmDataLoss: boolean): Promise<QueryResult> {
  return post<QueryResult>(`${base(bdbId)}/redo`, { confirm_data_loss: confirmDataLoss });
}

/** Returns the conflict that a refused undo, redo or revert reports. It returns null for any other error. */
export function conflictOf(error: unknown): ChangeConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as Partial<ChangeConflict> | undefined;
  return typeof body?.reason === "string" ? (body as ChangeConflict) : null;
}

/** Returns what a refused undo, redo or revert would lose for good. It returns null for any other error. */
export function dataLossOf(error: unknown): DataLoss[] | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const losses = (error.body as { data_loss?: DataLoss[] } | undefined)?.data_loss;
  return Array.isArray(losses) ? losses : null;
}
