/** Builds the reads behind a raw table's page: its rows a page at a time, and how many there are, all of them or those
 *  matching a search. */

import type { QueryRequest } from "../api/databases";
import { quoteIdent } from "./sql";

/** Returns the condition keeping the rows where any column contains `text`, in capitals or not; nothing to keep by when
 *  the text is blank. */
function searchCondition(columns: string[], text: string): { where: string; args: QueryRequest["args"] } {
  const searched = text.trim();
  if (searched === "" || columns.length === 0) return { where: "", args: undefined };
  // In a LIKE pattern % and _ stand for any text: typed in a search, they mean themselves.
  const pattern = `%${searched.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return {
    where: ` WHERE ${columns.map((column) => `${quoteIdent(column)} LIKE ? ESCAPE '\\'`).join(" OR ")}`,
    args: columns.map(() => ({ type: "text" as const, value: pattern })),
  };
}

/** Reads `limit` rows of a table from the `offset`-th one that matches the search. */
export function tableRowsQuery(
  table: string,
  columns: string[],
  search: string,
  { limit, offset }: { limit: number; offset: number },
): QueryRequest {
  const { where, args } = searchCondition(columns, search);
  return { sql: `SELECT * FROM ${quoteIdent(table)}${where} LIMIT ${limit} OFFSET ${offset}`, args };
}

/** Counts the rows of a table that match the search. */
export function tableCountQuery(table: string, columns: string[], search: string): QueryRequest {
  const { where, args } = searchCondition(columns, search);
  return { sql: `SELECT COUNT(*) FROM ${quoteIdent(table)}${where}`, args };
}

/** Whether a column's declared type holds numbers, by the names SQLite itself goes by. */
export function isNumericType(type: string): boolean {
  return /INT|REAL|FLOA|DOUB|NUM|DEC/i.test(type);
}
