/** Links to a bdb's views, with their filters, and to their rows, as the page's URL carries them. */

/** Starts the name of each URL parameter that sets a filter of the view, apart from the page's own ones. */
const FILTER_PREFIX = "p.";

/** Returns the view's filters that params carry, as a query string naming them without their prefix. */
export function readFilters(params: URLSearchParams): string {
  const filters = [...params].filter(([name]) => name.startsWith(FILTER_PREFIX));
  return new URLSearchParams(filters.map(([name, value]) => [name.slice(FILTER_PREFIX.length), value])).toString();
}

/** Replaces the view's filters in params with those of the query string filters, none when it is empty. */
export function writeFilters(params: URLSearchParams, filters: string): void {
  for (const name of new Set(params.keys())) {
    if (name.startsWith(FILTER_PREFIX)) params.delete(name);
  }
  for (const [name, value] of new URLSearchParams(filters)) params.append(FILTER_PREFIX + name, value);
}

/** Returns the rowid a ?row= parameter names, or null when it is absent or not a rowid. */
export function parseRowId(value: string | null): number | null {
  if (value === null || !/^-?\d+$/.test(value)) return null;
  const rowId = Number(value);
  return Number.isSafeInteger(rowId) ? rowId : null;
}

/**
 * Returns the link to a view as filtered in href, the address of the bdb's page showing it, and to one of its rows
 * unless rowId is null. The link names the view even when the page shows it for being the first one, and asks for hidden views
 * only when the view is one.
 */
export function viewLink(href: string, view: { id: string; hidden?: boolean }, rowId: number | null): string {
  const url = new URL(href);
  const shown = url.searchParams.get("view");
  // The filters and the day in the address are those of the view it names.
  if (shown !== null && shown !== view.id) {
    writeFilters(url.searchParams, "");
    url.searchParams.delete("day");
  }
  url.searchParams.set("view", view.id);
  if (view.hidden) url.searchParams.set("hidden", "1");
  else url.searchParams.delete("hidden");
  if (rowId === null) url.searchParams.delete("row");
  else url.searchParams.set("row", String(rowId));
  return url.href;
}
