/** The rules of editing a table view's cells in place, as plain functions of an edit action's params and a row's
 *  values: which columns edit, how each kind of value is committed, and what a cell's save sends. */

import type { Formula, FormulaParam } from "../../api/formulas";
import { buildRunParams, defaultFields, isLongTextParam, missingVisibleRequired, seedFieldsFromRow } from "./params";

/** Whether a param edits in a cell: one scalar value. A group, a multi-select and long text need the dialog. */
export function editsInCell(param: FormulaParam): boolean {
  return param.type !== "group" && !param.multiple && !isLongTextParam(param);
}

/** Whether a param's value is picked from a list. A pick is a complete choice the moment it is made, where typed
 *  text is complete only once the user says so. */
export function isPick(param: FormulaParam): boolean {
  return param.source === "lookup" || (param.options?.length ?? 0) > 0 || param.type === "boolean";
}

/** Whether a param's control offers a picker beside typing: a calendar, a clock. A value chosen there is complete;
 *  the same control typed into is not until the user says so. */
export function hasPicker(param: FormulaParam): boolean {
  return !isPick(param) && (param.type === "date" || param.type === "datetime" || param.type === "time");
}

/** Identifies one cell of a view: a row and the column it is in. */
export function cellKey(rowId: number, column: string): string {
  return `${rowId}:${column}`;
}

/**
 * What saving one cell sends to the edit action: every param seeded from the row, as the edit dialog seeds them,
 * with the edited one replaced by what was entered.
 *
 * `missing` is true when a required param ends up empty, the edited one included: such a save is not sent.
 */
export function cellRun(
  editParams: FormulaParam[],
  rowValues: Record<string, unknown>,
  edited: FormulaParam,
  raw: string,
): { missing: boolean; params: Record<string, unknown> } {
  const fields = {
    ...defaultFields(editParams),
    ...seedFieldsFromRow(editParams, rowValues),
    [edited.name]: { raw },
  };
  return { missing: missingVisibleRequired(editParams, fields), params: buildRunParams(editParams, fields) };
}

/** The item after `current` in `items`, or before it when going backward; null at either end, or when `current`
 *  is not one of them. */
export function neighbour<T>(items: T[], current: T, backward: boolean): T | null {
  const index = items.indexOf(current);
  if (index === -1) return null;
  return items[index + (backward ? -1 : 1)] ?? null;
}

/** What lets a record's fields be edited: the view the record was opened from, and its row there. */
export interface RecordEdit {
  /** The opening view, whose rows hold the record's row. */
  viewId: string;
  /** The opening view's edit action. */
  action: Formula;
  /** The record's row as the opening view holds it, by column name; null when it is not among its loaded rows. */
  rowValues: Record<string, unknown> | null;
  /** The row the opening view is itself opened on, when it is a detail. */
  parentRowId?: number | null;
}

/** The params of an edit action a record's fields can be edited through, by name: one value or a long text, and
 *  only those the opening view's row has a value for, the starting point of an edit. */
export function recordEditParams(edit: RecordEdit | undefined, params: FormulaParam[]): Map<string, FormulaParam> {
  const rowValues = edit?.rowValues;
  if (!rowValues) return new Map();
  return new Map(
    params.filter((p) => p.name in rowValues && (editsInCell(p) || isLongTextParam(p))).map((p) => [p.name, p]),
  );
}
