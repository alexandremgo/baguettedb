/**
 * One editable cell of a table-mode view: shows the stored value, and on a click (or Enter) puts over it the
 * control the matching action param would get in a dialog. A typed value commits on Enter, on Tab, or when focus
 * leaves the cell; a pick (a lookup, an option, a checkbox, a day chosen in a calendar) commits at once; Escape
 * gives the stored value back. Tab then opens the next editable cell, Shift-Tab the one before.
 *
 * The commit hands the raw form value up — running the action is the caller's. A commit the caller reports as
 * failed reopens the editor on what was entered, with the reason under it.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FormulaParam } from "../../api/formulas";
import { isNullValue } from "../../utils/cellValue";
import { showValue, type ValueFormat } from "../../utils/columnDisplay";
import { YesNoMark } from "../YesNoMark";
import { hasPicker, isPick, neighbour } from "./cells";
import { FieldControl } from "./FormulaParamForm";
import { seedRaw } from "./params";
import styles from "./InlineCell.module.css";

/** A commit that did not go through: what was entered, and why it was refused. */
export interface CellFailure {
  raw: string;
  message: string;
}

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
  /** The value an edit starts from, where it is not the one shown (a column showing a name for a stored id);
   *  absent, `value`. */
  editValue?: unknown;
  /** Puts the control in the flow, in place of the value, where there is no column for it to keep the width of; a
   *  blank value then reads "Empty", as in a list of fields. */
  inFlow?: boolean;
  rowId: number;
  /** The raw value of a write still in flight, shown in place of the stored one. */
  pendingRaw?: string;
  /** The cell's last commit, when it failed. */
  failure?: CellFailure;
  onCommit: (raw: string) => void;
  /** Called when the user gives up on a failed commit, or enters something else. */
  onDismissFailure?: () => void;
}

/** Marks every editable cell, so one can find the next. */
const cellMarker = "data-inline-cell";

/** Opens an editable cell found in the page: a click for one showing its value, the focus for a checkbox. */
function openCell(cell: HTMLElement) {
  if (cell.getAttribute("role") === "button") {
    cell.click();
  } else {
    cell.querySelector<HTMLElement>("input")?.focus();
  }
}

export function InlineCell({
  bdbId,
  param,
  label,
  format,
  value,
  editValue,
  inFlow,
  rowId,
  pendingRaw,
  failure,
  onCommit,
  onDismissFailure,
}: InlineCellProps) {
  const stored = seedRaw(editValue !== undefined ? editValue : value, param.type);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(stored);
  const slotRef = useRef<HTMLDivElement>(null);
  // Whether keys were pressed in the control: a value arriving without any came from its picker.
  const typedRef = useRef(false);
  // Set once the edit has ended, so the focus leaving the vanishing control does not end it a second time.
  const endedRef = useRef(false);

  // A failed commit reopens the editor on what was entered.
  const [seenFailure, setSeenFailure] = useState(failure);
  if (failure !== seenFailure) {
    setSeenFailure(failure);
    if (failure) {
      setDraft(failure.raw);
      setEditing(true);
    }
  }

  useEffect(() => {
    if (!editing) return;
    typedRef.current = false;
    endedRef.current = false;
    const control = slotRef.current?.querySelector<HTMLElement>("input, select, textarea");
    control?.focus();
    if (control instanceof HTMLInputElement && control.type === "text") {
      control.select();
    }
  }, [editing]);

  function start() {
    setDraft(stored);
    setEditing(true);
  }

  function cancel() {
    endedRef.current = true;
    setEditing(false);
    if (failure) onDismissFailure?.();
  }

  function finish(raw: string) {
    endedRef.current = true;
    setEditing(false);
    if (raw !== stored) {
      onCommit(raw);
    } else if (failure) {
      onDismissFailure?.();
    }
  }

  // A checkbox is its own display: one click is the whole edit.
  if (param.type === "boolean" && param.source !== "lookup") {
    return (
      <span className={styles.checkboxCell} {...{ [cellMarker]: "" }} onClick={(e) => e.stopPropagation()}>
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

  // The value at rest reads as the rest of its column does; a write in flight shows what was entered.
  const resting = pendingRaw ?? value;
  const shown = isNullValue(resting) || resting === "" ? null : showValue(resting, format);
  const restingText = shown?.kind === "text" ? shown.text : "";
  const restingContent: ReactNode =
    shown === null ? (
      <span className={styles.blank}>{inFlow ? "Empty" : "—"}</span>
    ) : shown.kind === "mark" ? (
      <YesNoMark yes={shown.yes} />
    ) : (
      shown.text
    );

  if (!editing) {
    return (
      <div
        className={[styles.display, pendingRaw !== undefined ? styles.pending : ""].filter(Boolean).join(" ")}
        role="button"
        tabIndex={0}
        aria-label={`Edit ${label}`}
        title={restingText || undefined}
        {...{ [cellMarker]: "" }}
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
        {restingContent}
      </div>
    );
  }

  const pick = isPick(param);

  /** Ends the edit as Tab does, and opens the cell next to this one. False when there is none that way. */
  function moveOn(backward: boolean): boolean {
    const slot = slotRef.current;
    const cells = [...(slot?.closest("table, dl")?.querySelectorAll<HTMLElement>(`[${cellMarker}]`) ?? [])];
    const next = slot ? neighbour(cells, slot, backward) : null;
    if (!next) return false;
    if (pick) cancel();
    else finish(draft);
    openCell(next);
    return true;
  }

  // The resting value stays in the cell, out of sight, and keeps its size: the control lies over it, so opening a
  // cell moves nothing in the table.
  return (
    <div ref={slotRef} className={inFlow ? undefined : styles.slot} {...{ [cellMarker]: "" }}>
      {!inFlow && (
        <div className={styles.display} aria-hidden="true" style={{ visibility: "hidden" }}>
          {restingContent}
        </div>
      )}
      <div
        className={inFlow ? styles.flowEditor : styles.editor}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // The row behind the cell opens its detail on Enter and Space: keys pressed in the editor stay here.
          e.stopPropagation();
          // A control that consumed the key for itself (an open picker closing on Escape) leaves the edit running.
          if (e.defaultPrevented) return;
          if (e.key === "Enter") {
            e.preventDefault();
            finish(draft);
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancel();
          } else if (e.key === "Tab") {
            if (moveOn(e.shiftKey)) e.preventDefault();
          } else {
            typedRef.current = true;
          }
        }}
        onBlur={(e) => {
          if (endedRef.current || e.currentTarget.contains(e.relatedTarget)) return;
          // Leaving a picker without picking changes nothing; leaving entered text keeps it, unless it is the very
          // text that was just refused.
          if (pick || (failure && draft === failure.raw)) {
            cancel();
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
          enterKeyHint="done"
          autoComplete="off"
          onChange={(raw) => {
            setDraft(raw);
            // A value that comes without a key pressed was chosen in the control's picker.
            if (pick || (hasPicker(param) && !typedRef.current && raw !== "")) finish(raw);
          }}
        />
        {failure && (
          <div className={styles.failure} role="alert">
            {failure.message}
          </div>
        )}
      </div>
    </div>
  );
}
