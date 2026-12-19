import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { listTables, describeTable, executeQuery } from "../api/databases";
import { tableCountQuery, tableRowsQuery } from "../utils/tableQuery";

export interface TableEntry {
  name: string;
  kind: "table" | "view" | "virtual";
}

const KIND_ORDER = { table: 0, view: 1, virtual: 2 };

/** Fetches what a bdb's database holds that can be read as a table: its tables, then its views, then its virtual
 *  tables, each by name. */
export function useTables(bdbId: string | undefined) {
  return useQuery({
    queryKey: ["tables", bdbId],
    queryFn: async () => {
      const result = await listTables(bdbId!);
      return result.rows
        .map((row): TableEntry => {
          const kind = row[1]?.value;
          return { name: String(row[0].value), kind: kind === "view" || kind === "virtual" ? kind : "table" };
        })
        .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name));
    },
    enabled: !!bdbId,
  });
}

/** Fetches the schema (column info) for a specific table. */
export function useTableSchema(bdbId: string | undefined, tableName: string | null) {
  return useQuery({
    queryKey: ["table-schema", bdbId, tableName],
    queryFn: () => describeTable(bdbId!, tableName!),
    enabled: !!bdbId && !!tableName,
  });
}

/** How many rows a page of a table holds. */
const PAGE_SIZE = 50;

/** Keeps what a query shows while its search changes, as long as it is about the same table. */
function keepForTable<T>(tableName: string | null) {
  return (previous: T | undefined, query: { queryKey: readonly unknown[] } | undefined) =>
    query?.queryKey[2] === tableName ? previous : undefined;
}

/** Fetches the rows of a table a page at a time, those where any column contains `search` when it is not blank.
 *  `columns` are the table's column names; a search waits for them. */
export function useTableRows(
  bdbId: string | undefined,
  tableName: string | null,
  columns: string[] | undefined,
  search: string,
) {
  return useInfiniteQuery({
    queryKey: ["table-data", bdbId, tableName, "rows", search],
    queryFn: async ({ pageParam }) => {
      // One row more than the page tells whether there is another page.
      const result = await executeQuery(
        bdbId!,
        tableRowsQuery(tableName!, columns ?? [], search, { limit: PAGE_SIZE + 1, offset: pageParam }),
      );
      return {
        columns: result.columns,
        rows: result.rows.slice(0, PAGE_SIZE),
        next: result.rows.length > PAGE_SIZE ? pageParam + PAGE_SIZE : undefined,
      };
    },
    initialPageParam: 0,
    getNextPageParam: (page) => page.next,
    enabled: !!bdbId && !!tableName && (search === "" || columns !== undefined),
    placeholderData: keepForTable(tableName),
  });
}

/** Counts the rows of a table, those where any column contains `search` when it is not blank. */
export function useTableCount(
  bdbId: string | undefined,
  tableName: string | null,
  columns: string[] | undefined,
  search: string,
) {
  return useQuery({
    queryKey: ["table-data", bdbId, tableName, "count", search],
    queryFn: async () => {
      const result = await executeQuery(bdbId!, tableCountQuery(tableName!, columns ?? [], search));
      return Number(result.rows[0]?.[0]?.value ?? 0);
    },
    enabled: !!bdbId && !!tableName && (search === "" || columns !== undefined),
    placeholderData: keepForTable(tableName),
  });
}
