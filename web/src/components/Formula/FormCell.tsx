/**
 * A table cell that runs its column's action when clicked. It is used when the action cannot be edited in the cell:
 * the action asks for several values, a list of rows, a long text, or nothing at all.
 *
 * The cell shows its value as the rest of its column does.
 */

import type { ReactNode } from "react";
import styles from "./FormCell.module.css";

interface FormCellProps {
  /** The column's name as the view shows it. */
  label: string;
  /** Runs the column's action on the cell's row. */
  onOpen: () => void;
  /** The cell's value, as the table shows it. */
  children: ReactNode;
}

export function FormCell({ label, onOpen, children }: FormCellProps) {
  return (
    <div
      className={styles.cell}
      role="button"
      tabIndex={0}
      aria-label={`Edit ${label}`}
      // The click is handled here first. The value's own click handlers do not run (a long text that opens in full,
      // a structured value that unfolds), and neither does the row's.
      onClickCapture={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onOpen();
        }
      }}
    >
      {children ?? <span className={styles.blank}>—</span>}
    </div>
  );
}
