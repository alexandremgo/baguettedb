/** Reads a view's rows as the app holds them, loaded again first: what a row is now, for a save that has to know
 *  whether it changed since it was shown. */

import type { QueryClient } from "@tanstack/react-query";
import type { FormulaRunResult } from "../../api/formulas";

/** A view's cached run: one result, or the pages of a paginated one. */
type CachedRun = FormulaRunResult | { pages: FormulaRunResult[] };

/**
 * Loads a view's shown rows again and returns the values of the row with the given rowid, by column name.
 *
 * Null when the row is not among them (deleted, or on a page not loaded): there is then nothing to compare with.
 */
export async function freshRowValues(
  queryClient: QueryClient,
  bdbId: string,
  viewId: string,
  rowId: number,
): Promise<Record<string, unknown> | null> {
  const queryKeys = [
    ["formula-run", bdbId, viewId],
    ["formula-detail", bdbId, viewId],
  ];
  await Promise.all(queryKeys.map((queryKey) => queryClient.refetchQueries({ queryKey, type: "active" })));
  for (const queryKey of queryKeys) {
    for (const [, cached] of queryClient.getQueriesData<CachedRun>({ queryKey })) {
      const pages = !cached ? [] : "pages" in cached ? cached.pages : [cached];
      for (const page of pages) {
        const rowIdIndex = page.columns.findIndex((c) => c.name === "rowid");
        const row = page.rows.find((r) => r[rowIdIndex]?.value === rowId);
        if (row) return Object.fromEntries(page.columns.map((c, i) => [c.name, row[i]?.value ?? null]));
      }
    }
  }
  return null;
}
