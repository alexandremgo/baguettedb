/** Changes API: a bdb's change log, page by page, and the calls that reverse a change. */

import { ApiError, get, post } from "./client";
import type { QueryResult } from "./databases";

/** One recorded change: a row written (DML) or a statement that changed the schema (DDL). */
export interface ChangeEntry {
  id: number;
  batch_id: string;
  kind: "DML" | "DDL";
  /** INSERT, UPDATE or DELETE for a row; CREATE, DROP or ALTER for the schema. */
  operation: string;
  /** How the entry came about: a direct change, or the writes of an undo, a redo or a revert. */
  origin: "change" | "undo" | "redo" | "revert";
  changed_by: string;
  changed_at: string;
  table_name?: string;
  row_id?: string;
  /** The row before the change; absent for an insert. */
  old_values?: Record<string, unknown>;
  /** The row after the change; absent for a delete. */
  new_values?: Record<string, unknown>;
  /** TABLE, INDEX, VIEW or TRIGGER. */
  object_type?: string;
  object_name?: string;
  /** For an ALTER TABLE: AddColumn, DropColumn, RenameColumn or RenameTo. */
  ddl_subtype?: string;
  ddl_statement?: string;
  ddl_metadata?: { ColumnName?: string; NewColumnName?: string; NewTableName?: string } | null;
}

/** The entries one request wrote: one save, one run of an action, one statement. */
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
  /** Where the next page starts; absent on the page reaching the oldest entry. */
  next_before?: number;
}

/** What a refused undo, redo or revert says about why. */
export interface ChangeConflict {
  reason: string;
  resolution_hints?: string[];
  /** The newer changes in the way. */
  blocked_by?: { id: number; batch_id: string }[];
}

const base = (bdbId: string) => `/api/databases/v1/bdbs/${bdbId}/database/changes`;

/** Reads one page of the change log, newest first: the entries older than `before`, or the latest ones. */
export function listChanges(bdbId: string, limit: number, before?: number): Promise<ChangesPage> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (before !== undefined) query.set("before", String(before));
  return get<ChangesPage>(`${base(bdbId)}?${query}`);
}

/** Reverts every change of the given batch (e.g. one formula run), as a new inverse batch. */
export function revertChangeBatch(bdbId: string, batchId: string): Promise<QueryResult> {
  return post<QueryResult>(`${base(bdbId)}/batch/${encodeURIComponent(batchId)}/revert`);
}

/** Undoes the caller's own last change. */
export function undoLastChange(bdbId: string): Promise<QueryResult> {
  return post<QueryResult>(`${base(bdbId)}/undo`);
}

/** Redoes the change the caller last undid. */
export function redoLastChange(bdbId: string): Promise<QueryResult> {
  return post<QueryResult>(`${base(bdbId)}/redo`);
}

/** The conflict a refused undo, redo or revert reports, or null for any other error. */
export function conflictOf(error: unknown): ChangeConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as Partial<ChangeConflict> | undefined;
  return typeof body?.reason === "string" ? (body as ChangeConflict) : null;
}
