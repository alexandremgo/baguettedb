/** A bdb's raw tables: one open at a time, its name picking another. The Rows tab shows the values as they are stored
 *  and searches the whole table; the Columns tab shows how the table is made. */

import { useEffect, useRef, useState } from "react";
import type { TableDescription } from "../../api/databases";
import { Badge } from "../../components/Badge";
import { EmptyState } from "../../components/EmptyState";
import { Menu } from "../../components/Menu";
import { SkeletonRows } from "../../components/Skeleton";
import { Table } from "../../components/Table";
import { ChevronDown, CornerDownLeft, Search, Table2, X } from "../../components/icons";
import { useTableCount, useTables, useTableSchema } from "../../hooks/useTables";
import type { TableEntry } from "../../utils/tableEntries";
import { TableRows } from "./TableRows";
import styles from "./TablesSection.module.css";

interface TablesSectionProps {
  bdbId: string;
  /** The table to open; the first one when null. */
  tableName: string | null;
  onOpenTable: (name: string) => void;
}

type Tab = "rows" | "columns";

const TABS: { tab: Tab; label: string }[] = [
  { tab: "rows", label: "Rows" },
  { tab: "columns", label: "Columns" },
];

/** What each kind of table is called above its name. */
const KIND_LABELS = { table: "Table", view: "View", virtual: "Virtual table" };

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;
}

export function TablesSection({ bdbId, tableName, onOpenTable }: TablesSectionProps) {
  const { data: tables, isLoading, error } = useTables(bdbId);
  const [tab, setTab] = useState<Tab>("rows");

  if (isLoading) return <SkeletonRows />;
  if (error) return <p className={styles.error}>{error.message}</p>;
  if (!tables || tables.length === 0) {
    return <EmptyState icon={Table2} title="No tables yet." hint="Ask your assistant to set this bdb up." />;
  }

  const open = tableName ?? tables[0].name;
  if (!tables.some((table) => table.name === open)) {
    return (
      <section>
        <TablePicker name={open} tables={tables} onOpenTable={onOpenTable} />
        <EmptyState icon={Table2} title={`This bdb has no table named ${open}.`} hint="Pick another one above." />
      </section>
    );
  }
  return (
    // A table opens with no search, whatever was searched in the one before.
    <OpenTable
      key={`${bdbId}/${open}`}
      bdbId={bdbId}
      name={open}
      tables={tables}
      tab={tab}
      onPickTab={setTab}
      onOpenTable={onOpenTable}
    />
  );
}

interface OpenTableProps {
  bdbId: string;
  name: string;
  tables: TableEntry[];
  tab: Tab;
  onPickTab: (tab: Tab) => void;
  onOpenTable: (name: string) => void;
}

function OpenTable({ bdbId, name, tables, tab, onPickTab, onOpenTable }: OpenTableProps) {
  const { data: schema, error } = useTableSchema(bdbId, name);
  const { data: count } = useTableCount(bdbId, name, undefined, "");
  const [search, setSearch] = useState("");

  const size = [
    count === undefined ? null : plural(count, "row"),
    schema ? plural(schema.columns.length, "column") : null,
  ].filter(Boolean);

  return (
    <section className={styles.section}>
      <header>
        <p className={styles.kind}>
          <Table2 size={14} aria-hidden="true" />
          {KIND_LABELS[schema?.kind ?? "table"]}
        </p>
        <TablePicker name={name} tables={tables} onOpenTable={onOpenTable} />
        {/* Keeps its line while the numbers load. */}
        <p className={styles.size}>{size.length > 0 ? size.join(" · ") : "\u00a0"}</p>
      </header>

      <div className={styles.bar}>
        <div role="tablist" aria-label="Table" className={styles.tabs}>
          {TABS.map(({ tab: key, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={[styles.tab, tab === key ? styles.tabActive : ""].join(" ")}
              onClick={() => onPickTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "rows" && <RowSearch searched={search} onSearch={setSearch} />}
      </div>

      {error && <p className={styles.error}>{error.message}</p>}
      {tab === "rows" ? (
        <TableRows
          bdbId={bdbId}
          tableName={name}
          columnNames={schema?.columns.map((column) => column.name)}
          search={search}
        />
      ) : (
        schema && <TableColumns schema={schema} tables={tables} onOpenTable={onOpenTable} />
      )}
    </section>
  );
}

/** The open table's name, as the page's heading; with other tables to go to, it opens their list. */
function TablePicker({
  name,
  tables,
  onOpenTable,
}: {
  name: string;
  tables: TableEntry[];
  onOpenTable: (name: string) => void;
}) {
  const others = tables.some((table) => table.name !== name);
  return (
    <div role="heading" aria-level={2} className={styles.heading}>
      {others ? (
        <span className={styles.picker}>
          <Menu
            align="left"
            aria-label={`${name}, pick another table`}
            title="Pick a table"
            label={
              <span className={styles.name}>
                <span className={styles.nameText}>{name}</span>
                <ChevronDown size={18} aria-hidden="true" />
              </span>
            }
            items={tables.map((table) => ({
              label: (
                <span className={[styles.tableItem, table.name === name ? styles.tableItemOpen : ""].join(" ")}>
                  {table.name}
                  {table.kind !== "table" && (
                    <span className={styles.itemKind}>{KIND_LABELS[table.kind].toLowerCase()}</span>
                  )}
                </span>
              ),
              onSelect: () => onOpenTable(table.name),
            }))}
          />
        </span>
      ) : (
        <span className={styles.name}>
          <span className={styles.nameText}>{name}</span>
        </span>
      )}
    </div>
  );
}

/** A magnifying glass that unfolds into a search field, and folds back once left empty. The search runs on Enter, or on
 *  the button that shows while the text typed is not the one searched. */
function RowSearch({ searched, onSearch }: { searched: string; onSearch: (text: string) => void }) {
  const [open, setOpen] = useState(searched !== "");
  const [text, setText] = useState(searched);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!open) {
    return (
      <button
        type="button"
        className={styles.searchButton}
        aria-label="Search the rows"
        title="Search the rows"
        onClick={() => setOpen(true)}
      >
        <Search size={16} aria-hidden="true" />
      </button>
    );
  }

  function close() {
    setText("");
    onSearch("");
    setOpen(false);
  }

  return (
    <form
      role="search"
      className={styles.search}
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text.trim());
      }}
    >
      <Search size={15} aria-hidden="true" className={styles.searchIcon} />
      <input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        className={styles.searchInput}
        placeholder="Search the rows"
        aria-label="Search the rows"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
        }}
        onBlur={() => {
          if (text.trim() === "") close();
        }}
      />
      {text.trim() !== searched && (
        <button type="submit" className={styles.searchAction} aria-label="Search" title="Search (Enter)">
          <CornerDownLeft size={14} aria-hidden="true" />
        </button>
      )}
      <button type="button" className={styles.searchAction} aria-label="Close the search" onClick={close}>
        <X size={14} aria-hidden="true" />
      </button>
    </form>
  );
}

/** The table's columns with their type, what they must hold, their default and the column they point to. */
function TableColumns({
  schema,
  tables,
  onOpenTable,
}: {
  schema: TableDescription;
  tables: TableEntry[];
  onOpenTable: (name: string) => void;
}) {
  return (
    <Table
      className={styles.grid}
      columns={[
        { key: "name", header: "Name", render: (column) => <code className={styles.columnName}>{column.name}</code> },
        {
          key: "type",
          header: "Type",
          render: (column) => <span className={styles.type}>{column.type || "any"}</span>,
        },
        {
          key: "constraints",
          header: "Constraints",
          render: (column) => (
            <span className={styles.constraints}>
              {column.primary_key && <Badge>Primary key</Badge>}
              {column.not_null && <Badge>Not null</Badge>}
            </span>
          ),
        },
        {
          key: "default",
          header: "Default",
          render: (column) => column.default && <code className={styles.type}>{column.default}</code>,
        },
        {
          key: "references",
          header: "Points to",
          render: (column) => {
            const target = schema.foreign_keys.find((key) => key.from === column.name);
            if (!target) return null;
            const label = target.to ? `${target.table}.${target.to}` : target.table;
            if (!tables.some((table) => table.name === target.table))
              return <code className={styles.type}>{label}</code>;
            return (
              <button type="button" className={styles.link} onClick={() => onOpenTable(target.table)}>
                {label}
              </button>
            );
          },
        },
      ]}
      data={schema.columns}
      rowKey={(column) => column.name}
    />
  );
}
