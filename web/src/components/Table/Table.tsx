/** Generic data table with typed columns, custom cell renderers, and empty state. */

import { useEffect, useRef, type ReactNode } from "react";
import { EmptyState } from "../EmptyState";
import { Inbox } from "../icons";
import { formatCellValue } from "../../utils/cellValue";
import styles from "./Table.module.css";

interface Column<T> {
  key: string;
  header: ReactNode;
  /** Right-aligns the column (numbers scan better against a common right edge). */
  align?: "left" | "right";
  /** Shrink-wraps the column to its content — for control columns (checkbox, row menu), so data
   *  columns share the leftover width. */
  fit?: boolean;
  /** Keeps the column in view while the others scroll sideways. "start" and "end" are for a narrow control column,
   *  at the left and at the right. "first" is for the first data column: on a phone it scrolls with the rest. */
  pinned?: "start" | "first" | "end";
  render?: (row: T) => ReactNode;
}

interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  rowKey: (row: T, index: number) => string;
  emptyMessage?: string;
  className?: string;
  /** Optional click handler invoked when a row is clicked. Adds a hover/cursor
   * affordance and keyboard activation (Enter/Space) on each row. */
  onRowClick?: (row: T) => void;
  /** The key of a row to draw the eye to: it is brought into view and flashes once. */
  highlightedKey?: string;
}

export function Table<T>({
  columns,
  data,
  rowKey,
  emptyMessage = "No data",
  className,
  onRowClick,
  highlightedKey,
}: TableProps<T>) {
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlightedKey === undefined) return;
    const row = [...(wrapperRef.current?.querySelectorAll<HTMLElement>("tr[data-row-key]") ?? [])].find(
      (candidate) => candidate.dataset.rowKey === highlightedKey,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [highlightedKey]);

  // Tells the styles which sides have columns out of view, to draw an edge on the pinned columns there.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const update = () => {
      const hidden = wrapper.scrollWidth - wrapper.clientWidth;
      wrapper.toggleAttribute("data-more-left", wrapper.scrollLeft > 1);
      wrapper.toggleAttribute("data-more-right", hidden - wrapper.scrollLeft > 1);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    if (wrapper.firstElementChild) observer.observe(wrapper.firstElementChild);
    wrapper.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      wrapper.removeEventListener("scroll", update);
    };
  }, []);

  const pinClasses = { start: styles.pinnedStart, first: styles.pinnedFirst, end: styles.pinnedEnd };
  const hasStart = columns.some((col) => col.pinned === "start");
  const cellClass = (base: string, col: Column<T>) =>
    [
      base,
      col.align === "right" ? styles.right : "",
      col.fit ? styles.fit : "",
      col.pinned ? `${styles.pinned} ${pinClasses[col.pinned]}` : "",
    ]
      .filter(Boolean)
      .join(" ");

  return (
    <div ref={wrapperRef} className={[styles.wrapper, className ?? ""].filter(Boolean).join(" ")}>
      <table className={[styles.table, hasStart ? styles.withStart : ""].filter(Boolean).join(" ")}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} className={cellClass(styles.th, col)}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row, index) => (
            <tr
              key={rowKey(row, index)}
              data-row-key={rowKey(row, index)}
              className={[
                styles.tr,
                onRowClick ? styles.clickable : "",
                rowKey(row, index) === highlightedKey ? styles.highlighted : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onRowClick(row);
                      }
                    }
                  : undefined
              }
              tabIndex={onRowClick ? 0 : undefined}
              role={onRowClick ? "button" : undefined}
            >
              {columns.map((col) => (
                <td key={col.key} className={cellClass(styles.td, col)}>
                  {col.render
                    ? col.render(row)
                    : formatCellValue((row as Record<string, unknown>)[col.key], "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {data.length === 0 && (
        <div className={styles.empty}>
          <EmptyState compact icon={Inbox} title={emptyMessage} />
        </div>
      )}
    </div>
  );
}
