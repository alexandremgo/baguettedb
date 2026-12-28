/** The row a link opens, as the page's URL carries it. */

/** Returns the rowid a ?row= parameter names, or null when it is absent or not a rowid. */
export function parseRowId(value: string | null): number | null {
  if (value === null || !/^-?\d+$/.test(value)) return null;
  const rowId = Number(value);
  return Number.isSafeInteger(rowId) ? rowId : null;
}
