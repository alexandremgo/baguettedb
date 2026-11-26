/**
 * One editable cell of a table-mode view: shows the stored value, and on a click (or Enter) swaps it for the
 * control the matching action param would get in a dialog. A typed value commits on Enter or when focus leaves the
 * cell; a pick (lookup, option select, checkbox) commits at once; Escape gives the stored value back. The commit
 * hands the raw form value up — running the action is the caller's.
 */

import { useEffect, useRef, useState } from "react";
import type { FormulaParam } from "../../api/formulas";
import { isNullValue } from "../../utils/cellValue";
import { showValue, type ValueFormat } from "../../utils/columnDisplay";
import { YesNoMark } from "../YesNoMark";
import { FieldControl } from "./FormulaParamForm";
import { seedRaw } from "./params";
import styles from "./InlineCell.module.css";

interface InlineCellProps {
  bdbId: string;
  /** The edit action's param this column writes through; its type picks the control. */
  param: FormulaParam;
  /** The column's name as the view shows it. */
  label: string;
  /** How the column's values are shown while the cell is not being edited. */
  format?: ValueFormat;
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

export function InlineCell({ bdbId, param, label, format, value, rowId, pendingRaw, onCommit }: InlineCellProps) {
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
          label={label}
          value={pendingRaw ?? stored}
          onChange={(raw) => {
            if (raw !== stored) onCommit(raw);
          }}
        />
      </span>
    );
  }

  if (!editing) {
    // The value at rest reads as the rest of its column does; a write in flight shows what was typed.
    const resting = pendingRaw ?? value;
    const shown = isNullValue(resting) || resting === "" ? null : showValue(resting, format);
    const text = shown?.kind === "text" ? shown.text : "";
    return (
      <div
        className={[styles.display, pendingRaw !== undefined ? styles.pending : ""].filter(Boolean).join(" ")}
        role="button"
        tabIndex={0}
        aria-label={`Edit ${label}`}
        title={text || undefined}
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
        {shown === null ? (
          <span className={styles.blank}>—</span>
        ) : shown.kind === "mark" ? (
          <YesNoMark yes={shown.yes} />
        ) : (
          shown.text
        )}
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
        label={label}
        value={draft}
        hideBlankOption={stored !== "" && (param.options?.some((o) => o.value === stored) ?? false)}
        selectionRowId={rowId}
        fullWidthLookup
        onChange={(raw) => {
          setDraft(raw);
          if (immediate) finish(raw);
        }}
      />
    </div>
  );
}
