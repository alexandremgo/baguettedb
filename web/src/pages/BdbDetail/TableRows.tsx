/** The rows of a raw table, a page at a time: each value as it is stored, with its column's type beside the column's
 *  name. */

import type { Value } from "../../api/databases";
import { Button } from "../../components/Button";
import { SkeletonRows } from "../../components/Skeleton";
import { Table } from "../../components/Table";
import { TruncatedCell } from "../../components/TruncatedCell/TruncatedCell";
import { useTableCount, useTableRows } from "../../hooks/useTables";
import { isNullValue } from "../../utils/cellValue";
import { isNumericType } from "../../utils/tableQuery";
import styles from "./TablesSection.module.css";

/** The longest text shown whole in a cell; a longer one is cut and opens on a click. */
const MAX_CELL_LENGTH = 60;

interface TableRowsProps {
  bdbId: string;
  tableName: string;
  /** The table's column names, which a search looks through; undefined while they load. */
  columnNames: string[] | undefined;
  /** Keeps the rows where any column contains this text; every row when empty. */
  search: string;
}

export function TableRows({ bdbId, tableName, columnNames, search }: TableRowsProps) {
  const { data, error, isPlaceholderData, hasNextPage, isFetchingNextPage, fetchNextPage } = useTableRows(
    bdbId,
    tableName,
    columnNames,
    search,
  );
  const { data: total } = useTableCount(bdbId, tableName, columnNames, search);

  if (error && !data) return <p className={styles.error}>{error.message}</p>;
  if (!data) return <SkeletonRows />;

  const rows = data.pages.flatMap((page) => page.rows);
  const searching = search !== "";
  const allShown = total !== undefined && rows.length >= total;
  const noun = `${searching ? "matching " : ""}row${total === 1 ? "" : "s"}`;
  const shown = rows.length.toLocaleString();

  return (
    <div className={isPlaceholderData ? styles.stale : undefined}>
      <Table
        className={styles.grid}
        columns={data.pages[0].columns.map((column, i) => ({
          key: column.name,
          header: (
            <>
              <code className={styles.columnName}>{column.name}</code>{" "}
              <span className={styles.headerType}>{column.decl_type}</span>
            </>
          ),
          align: isNumericType(column.decl_type) ? "right" : "left",
          render: (row: Value[]) => <RawValue value={row[i]?.value} />,
        }))}
        data={rows}
        rowKey={(_, i) => String(i)}
        emptyMessage={searching ? "No row contains this text." : "No rows yet."}
      />
      {/* With every row shown, the count under the table's name says it all. */}
      {rows.length > 0 && (searching || !allShown) && (
        <div className={styles.footer}>
          <span>
            {allShown || total === undefined ? `${shown} ${noun}` : `${shown} of ${total.toLocaleString()} ${noun}`}
          </span>
          {hasNextPage && (
            <Button size="sm" variant="ghost" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
              Load more
            </Button>
          )}
          {error && <span className={styles.error}>{error.message}</span>}
        </div>
      )}
    </div>
  );
}

/** A value as it is stored: null in grey, a number in fixed-width digits, a long text cut. */
function RawValue({ value }: { value: unknown }) {
  if (isNullValue(value)) return <span className={styles.null}>null</span>;
  if (typeof value === "number") return <span className={styles.number}>{value}</span>;
  return (
    <TruncatedCell maxLength={MAX_CELL_LENGTH} copyable>
      {String(value)}
    </TruncatedCell>
  );
}
