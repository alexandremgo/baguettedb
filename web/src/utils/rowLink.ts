/** Links to a bdb's views and to their rows, as the page's URL carries them. */

/** Returns the rowid a ?row= parameter names, or null when it is absent or not a rowid. */
export function parseRowId(value: string | null): number | null {
  if (value === null || !/^-?\d+$/.test(value)) return null;
  const rowId = Number(value);
  return Number.isSafeInteger(rowId) ? rowId : null;
}

/**
 * Returns the link to a view, and to one of its rows unless rowId is null, from href, the address of the bdb's page
 * showing it. The link names the view even when the page shows it for being the first one, and asks for hidden views
 * only when the view is one.
 */
export function viewLink(href: string, view: { id: string; hidden?: boolean }, rowId: number | null): string {
  const url = new URL(href);
  url.searchParams.set("view", view.id);
  if (view.hidden) url.searchParams.set("hidden", "1");
  else url.searchParams.delete("hidden");
  if (rowId === null) url.searchParams.delete("row");
  else url.searchParams.set("row", String(rowId));
  return url.href;
}
