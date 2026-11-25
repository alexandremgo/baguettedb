/**
 * One editable cell of a table-mode view: shows the stored value, and on a click (or Enter) swaps it for the
 * control the matching action param would get in a dialog. A typed value commits on Enter or when focus leaves the
 * cell; a pick (lookup, option select, checkbox) commits at once; Escape gives the stored value back. The commit
 * hands the raw form value up — running the action is the caller's.
 */

import { useEffect, useRef, useState } from "react";
import type { FormulaParam } from "../../api/formulas";
import { formatCellValue } from "../../utils/cellValue";
import { FieldControl } from "./FormulaParamForm";
import { seedRaw } from "./params";
import styles from "./InlineCell.module.css";

interface InlineCellProps {
  bdbId: string;
  /** The edit action's param this column writes through; its type picks the control. */
  param: FormulaParam;
  /** The cell's stored value. */
  value: unknown;
  rowId: number;
  /** The raw value of a write still in flight, shown in place of the stored one. */
  pendingRaw?: string;
  onCommit: (raw: string) => void;
}

/** A pick is a complete choice the moment it is made; typed text is complete only once the user says so. */
function commitsOnChange(param: FormulaParam): boolean {
  return param.source === "lookup" || (param.options?.length ?? 0) > 0 || param.type === "boolean";
}

export function InlineCell({ bdbId, param, value, rowId, pendingRaw, onCommit }: InlineCellProps) {
  const stored = seedRaw(value, param.type);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(stored);
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editing) return;
    const control = editorRef.current?.querySelector<HTMLElement>("input, select, textarea");
    control?.focus();
    if (control instanceof HTMLInputElement && control.type === "text") {
      control.select();
    }
  }, [editing]);

  function start() {
    setDraft(stored);
    setEditing(true);
  }

  function finish(raw: string) {
    setEditing(false);
    if (raw !== stored) {
      onCommit(raw);
    }
  }

  // A checkbox is its own display: one click is the whole edit.
  if (param.type === "boolean" && param.source !== "lookup") {
    return (
      <span className={styles.checkboxCell} onClick={(e) => e.stopPropagation()}>
        <FieldControl
          bdbId={bdbId}
          param={param}
          value={pendingRaw ?? stored}
          onChange={(raw) => {
            if (raw !== stored) onCommit(raw);
          }}
        />
      </span>
    );
  }

  if (!editing) {
    const shown = pendingRaw ?? formatCellValue(value, "");
    return (
      <div
        className={[styles.display, pendingRaw !== undefined ? styles.pending : ""].filter(Boolean).join(" ")}
        role="button"
        tabIndex={0}
        aria-label={`Edit ${param.name}`}
        title={shown}
        onClick={(e) => {
          e.stopPropagation();
          start();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            start();
          }
        }}
      >
        {shown === "" ? <span className={styles.blank}>—</span> : shown}
      </div>
    );
  }

  const immediate = commitsOnChange(param);
  return (
    <div
      ref={editorRef}
      className={styles.editor}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // The row behind the cell opens its detail on Enter and Space: keys typed in the editor stay here.
        e.stopPropagation();
        // A control that consumed the key for itself (an open picker closing on Escape) leaves the edit running.
        if (e.defaultPrevented) return;
        if (e.key === "Enter") {
          e.preventDefault();
          finish(draft);
        } else if (e.key === "Escape") {
          e.preventDefault();
          setEditing(false);
        }
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        // Leaving a picker without picking changes nothing; leaving typed text keeps it.
        if (immediate) {
          setEditing(false);
        } else {
          finish(draft);
        }
      }}
    >
      <FieldControl
        bdbId={bdbId}
        param={param}
        value={draft}
        hideBlankOption={stored !== "" && (param.options?.some((o) => o.value === stored) ?? false)}
        selectionRowId={rowId}
        fullWidthLookup
        plainMultiline
        rows={3}
        onChange={(raw) => {
          setDraft(raw);
          if (immediate) finish(raw);
        }}
      />
    </div>
  );
}
