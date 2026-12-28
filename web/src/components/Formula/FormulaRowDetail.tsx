/**
 * Shows a clicked row's detail in a panel along the window's right edge: the row's title, its own actions as buttons,
 * then the result of the parent view's row-detail formula, run with the row's rowid. A detail view carrying its own display config renders
 * interactively (a checklist or card grid of the row's children, with the parent row bound as
 * :parent_rowid to slotted actions declaring it); otherwise a single row renders as a record card
 * (field: value) and several rows as a table, under the row's own fields. Stays mounted with rowId=null while closed
 * so the run only fires on a click. An interactive detail filling its own detail slot renders this component
 * recursively: each drill level opens a panel in the same place, with a back button.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Column, Value } from "../../api/databases";
import type { Formula } from "../../api/formulas";
import { roleColumn, runFormula } from "../../api/formulas";
import { copyText } from "../../utils/clipboard";
import { columnPresentation } from "../../utils/columnDisplay";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Check, ChevronDown, ChevronLeft, ChevronUp, Link2, X } from "../icons";
import { QueryResultTable } from "../QueryResultTable";
import { SkeletonRows } from "../Skeleton";
import { useFormulas } from "../../hooks/useFormulas";
import { useLaneLayout } from "../../hooks/useLaneLayout";
import { promptParamsOf } from "./actions";
import { formulaTitle } from "./selectors";
import { FormulaBoardView } from "./FormulaBoardView";
import { FormulaCalendarView } from "./FormulaCalendarView";
import { FormulaCardsView } from "./FormulaCardsView";
import { FormulaChecklistView } from "./FormulaChecklistView";
import { type RecordEdit, recordEditParams } from "./cells";
import { FormulaRecordCard, type RecordCardHandle } from "./FormulaRecordCard";
import { isLongTextParam, windowRunParams } from "./params";
import { useSlotInteractions } from "./slotInteractions";
import { initialWindowOf, type DayWindow } from "../../utils/calendar";
import styles from "./FormulaRowDetail.module.css";

/** The row details are opened on, as the view listing it holds it. */
export interface DetailRow {
  view: Formula;
  /** The formulas attached to the view, for the row's own actions. */
  attached: Formula[];
  columns: Column[];
  values: Value[];
  /** When the view's rows were last loaded. */
  loadedAt: number;
  /** Set when the view itself lists the children of a row, bound as :parent_rowid to the row's actions. */
  parentRowId?: number | null;
}

interface FormulaRowDetailProps {
  bdbId: string;
  formula: Formula;
  rowId: number | null;
  onClose: () => void;
  /** Whether the member can run the detail's slotted mutations; null while the bdb loads. */
  canWrite: boolean | null;
  /** Lets a single row's fields be edited in place, through the opening view's edit action. */
  edit?: RecordEdit;
  /** The row the details are about: its title heads the panel, and its actions and fields show in it. */
  row?: DetailRow;
  /** Open the row before or after this one in the view; null at either end. */
  onPrev?: (() => void) | null;
  onNext?: (() => void) | null;
  /** The link that opens these details, offered as a copy button; unset for details with no link of their own. */
  link?: string;
  /** Set for details opened from within other details: shows a back button that closes these. */
  onBack?: () => void;
}

/** Returns a row's title: its view's title column, or else its first column, as text. */
function rowTitle(row: DetailRow): string | null {
  const titleName = roleColumn(row.view.display, "title");
  let index = titleName ? row.columns.findIndex((c) => c.name === titleName) : -1;
  if (index === -1) index = row.columns.findIndex((c) => c.name !== "rowid");
  const value = index === -1 ? null : row.values[index]?.value;
  return value == null || value === "" ? null : String(value);
}

/** Keeps the arrow keys for the field being typed in. */
function typingIn(target: EventTarget): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

export function FormulaRowDetail({
  bdbId,
  formula,
  rowId,
  onClose,
  canWrite,
  edit,
  row,
  onPrev,
  onNext,
  link,
  onBack,
}: FormulaRowDetailProps) {
  // A calendar detail's visible days, bound to its window pair like a top-level calendar's.
  const [calendarWindow, setCalendarWindow] = useState<DayWindow>(() =>
    initialWindowOf(formula.display?.window, new Date()),
  );
  const [laneLayout] = useLaneLayout(formula.id);
  const query = useQuery({
    queryKey: ["formula-detail", bdbId, formula.id, rowId, calendarWindow],
    queryFn: () =>
      runFormula(bdbId, formula.id, {
        params: { rowid: rowId, ...windowRunParams(formula, calendarWindow) },
      }),
    enabled: rowId !== null,
  });
  const { data: allFormulas = [] } = useFormulas(bdbId);

  const result = query.data;
  const errorMessage = query.error instanceof Error ? query.error.message : null;

  // An interactive detail activates like a top-level styled mode: config present and its columns
  // still in the result; a drifted config degrades to the static rendering.
  const display = formula.display;
  const styledMode =
    display?.mode === "checklist" ||
    display?.mode === "cards" ||
    display?.mode === "board" ||
    display?.mode === "calendar"
      ? display.mode
      : null;
  const columns = result?.columns ?? [];
  const modeColumnsOk =
    styledMode != null &&
    columns.some((c) => c.name === roleColumn(display, "title")) &&
    (styledMode === "checklist"
      ? !roleColumn(display, "check") || columns.some((c) => c.name === roleColumn(display, "check"))
      : !roleColumn(display, "body") ||
        columns.some((c) => c.name === roleColumn(display, "body"))) &&
    (styledMode !== "board" || columns.some((c) => c.name === roleColumn(display, "group"))) &&
    (styledMode !== "calendar" || columns.some((c) => c.name === roleColumn(display, "day")));
  const activeMode = result && modeColumnsOk ? styledMode : null;
  const attached = allFormulas.filter((f) => f.attached_to_formula_id === formula.id);
  const rowIdColumn = columns.findIndex((c) => c.name === "rowid");
  const presentation = columnPresentation(formula.display);
  const recordRef = useRef<RecordCardHandle>(null);
  const isRecord = result != null && activeMode == null && result.rows.length === 1;
  // A record with a long text to edit in place gets the room to write in.
  const editsLongText =
    isRecord &&
    edit != null &&
    [...recordEditParams(edit, promptParamsOf(edit.action)).values()].some(
      (p) => isLongTextParam(p) && columns.some((c) => c.name === p.name),
    );

  const childRef = display?.slots?.detail;
  const childView = childRef ? (attached.find((f) => f.id === childRef) ?? null) : null;
  const [childRowId, setChildRowId] = useState<number | null>(null);
  // The component stays mounted while closed, so a stale child drill would flash on reopen.
  if (rowId === null && childRowId !== null) setChildRowId(null);
  // A child's record is edited through this detail's own edit action, from the child's row here.
  const childEditAction = canWrite === true ? attached.find((f) => f.id === display?.slots?.edit) : undefined;
  const childIndex = result ? result.rows.findIndex((r) => r[rowIdColumn]?.value === childRowId) : -1;
  const childRow = childIndex === -1 ? undefined : result?.rows[childIndex];
  const childStep = (by: number) => {
    const next = result?.rows[childIndex + by];
    return childIndex === -1 || !next ? null : () => setChildRowId(Number(next[rowIdColumn]?.value));
  };
  const childEdit: RecordEdit | undefined =
    childEditAction && childRowId !== null
      ? {
          viewId: formula.id,
          action: childEditAction,
          rowValues: childRow ? Object.fromEntries(columns.map((c, i) => [c.name, childRow[i]?.value ?? null])) : null,
          parentRowId: rowId,
        }
      : undefined;

  // The row's own fields head a detail that lists other rows; a detail that is a record already is the row's fields.
  const showsRowFields = row != null && rowId !== null && result != null && !isRecord;
  // The row's own fields leave out what the view writes only to draw it: the title the panel is headed with, a card's
  // body, and the display_ columns a view composes that text in. A checklist's body stays: the list cuts it after three
  // lines, so the whole text is read and edited here.
  const drawnBody = row && row.view.display?.mode !== "checklist" ? roleColumn(row.view.display, "body") : undefined;
  const drawnOnly = row
    ? new Set([roleColumn(row.view.display, "title"), drawnBody].filter(Boolean))
    : new Set();
  const fieldIndexes = row
    ? row.columns.flatMap((c, i) =>
        c.name === "rowid" || drawnOnly.has(c.name) || c.name.startsWith("display_") ? [] : [i],
      )
    : [];

  function handleKeyDown(e: KeyboardEvent<HTMLDialogElement>) {
    if (typingIn(e.target)) return;
    const step = e.key === "ArrowUp" ? onPrev : e.key === "ArrowDown" ? onNext : null;
    if (!step) return;
    e.preventDefault();
    step();
  }

  const content = (
    <>
      {query.isLoading && <SkeletonRows count={2} />}
      {errorMessage && <div className={styles.error}>{errorMessage}</div>}

      {showsRowFields && (
        <FormulaRecordCard
          ref={recordRef}
          bdbId={bdbId}
          formula={row.view}
          columns={fieldIndexes.map((i) => row.columns[i])}
          row={fieldIndexes.map((i) => row.values[i])}
          rowId={rowId}
          loadedAt={row.loadedAt}
          edit={edit}
        />
      )}
      {showsRowFields && (activeMode != null || result.rows.length > 1) && (
        <h3 className={styles.section}>{formulaTitle(formula)}</h3>
      )}

      {result && activeMode === "checklist" && (
        <FormulaChecklistView
          bdbId={bdbId}
          formula={formula}
          columns={columns}
          rows={result.rows}
          rowIdColumn={rowIdColumn}
          attached={attached}
          canWrite={canWrite === true}
          hasDetail={childView != null}
          onOpenDetail={setChildRowId}
          parentRowId={rowId}
        />
      )}
      {result && activeMode === "cards" && (
        <FormulaCardsView
          bdbId={bdbId}
          formula={formula}
          columns={columns}
          rows={result.rows}
          rowIdColumn={rowIdColumn}
          attached={attached}
          canWrite={canWrite === true}
          hasDetail={childView != null}
          onOpenDetail={setChildRowId}
          parentRowId={rowId}
        />
      )}
      {result && activeMode === "board" && (
        <FormulaBoardView
          bdbId={bdbId}
          formula={formula}
          columns={columns}
          rows={result.rows}
          rowIdColumn={rowIdColumn}
          attached={attached}
          canWrite={canWrite === true}
          hasDetail={childView != null}
          onOpenDetail={setChildRowId}
          parentRowId={rowId}
          layout={laneLayout}
        />
      )}
      {result && activeMode === "calendar" && (
        <FormulaCalendarView
          bdbId={bdbId}
          formula={formula}
          columns={columns}
          rows={result.rows}
          rowIdColumn={rowIdColumn}
          attached={attached}
          canWrite={canWrite === true}
          hasDetail={childView != null}
          onOpenDetail={setChildRowId}
          parentRowId={rowId}
          window={calendarWindow}
          onWindowChange={setCalendarWindow}
          layout={laneLayout}
        />
      )}

      {result && activeMode == null && result.rows.length === 0 && (
        <p className={styles.status}>No detail for this row.</p>
      )}
      {isRecord && rowId !== null && (
        <FormulaRecordCard
          ref={recordRef}
          bdbId={bdbId}
          formula={formula}
          columns={result.columns}
          row={result.rows[0]}
          rowId={rowId}
          loadedAt={query.dataUpdatedAt}
          edit={edit}
        />
      )}
      {result && activeMode == null && result.rows.length > 1 && (
        <QueryResultTable result={result} emptyMessage="No rows." hideRowIdColumn presentation={presentation} />
      )}

    </>
  );

  return (
    <Dialog
      open={rowId !== null}
      onClose={onClose}
      title={(row && rowTitle(row)) ?? formulaTitle(formula)}
      className={editsLongText ? styles.writingRoom : undefined}
      side
      // An edit in progress is saved first; the panel closes once it is.
      canClose={() => recordRef.current?.leave(onClose) ?? true}
      // A click beside the panel keeps it open while a field holds text not saved yet.
      holdOnOutsideClick={() => recordRef.current?.hasChanges() ?? false}
      onKeyDown={handleKeyDown}
      headerStart={
        onBack && (
          <button type="button" className={styles.headerButton} aria-label="Back" title="Back" onClick={onBack}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
        )
      }
      headerEnd={
        <>
          {link !== undefined && <CopyLinkButton key={link} link={link} />}
          {(onPrev !== undefined || onNext !== undefined) && (
            <>
              <button
                type="button"
                className={styles.headerButton}
                aria-label="Previous row"
                title="Previous row (↑)"
                disabled={!onPrev}
                onClick={() => onPrev?.()}
              >
                <ChevronUp size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.headerButton}
                aria-label="Next row"
                title="Next row (↓)"
                disabled={!onNext}
                onClick={() => onNext?.()}
              >
                <ChevronDown size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </>
      }
    >
      {row && rowId !== null && canWrite !== null ? (
        <RowPeek bdbId={bdbId} rowId={rowId} row={row} canWrite={canWrite}>
          {content}
        </RowPeek>
      ) : (
        content
      )}

      {childView && (
        <FormulaRowDetail
          bdbId={bdbId}
          formula={childView}
          rowId={childRowId}
          onClose={() => setChildRowId(null)}
          canWrite={canWrite}
          edit={childEdit}
          row={
            childRow
              ? { view: formula, attached, columns, values: childRow, loadedAt: query.dataUpdatedAt, parentRowId: rowId }
              : undefined
          }
          onPrev={childStep(-1)}
          onNext={childStep(1)}
          onBack={() => setChildRowId(null)}
        />
      )}
    </Dialog>
  );
}

/** Copies link when clicked. The answer shows on the button itself: a toast would sit behind the panel. */
function CopyLinkButton({ link }: { link: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const label = copied === null ? "Copy link" : copied ? "Link copied" : "Couldn't copy the link";
  const Icon = copied === null ? Link2 : copied ? Check : X;

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      className={styles.headerButton}
      aria-label={label}
      title={label}
      onClick={() => void copyText(link).then(setCopied)}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

/** Puts the row's own actions above its details, one button each, the edit first. */
function RowPeek({
  bdbId,
  rowId,
  row,
  canWrite,
  children,
}: {
  bdbId: string;
  rowId: number;
  row: DetailRow;
  canWrite: boolean;
  children: ReactNode;
}) {
  const slot = useSlotInteractions({
    bdbId,
    formula: row.view,
    attached: row.attached,
    canWrite,
    hasDetail: false,
    onOpenDetail: () => {},
    columns: row.columns,
    parentRowId: row.parentRowId,
    offersAdd: false,
    inPanel: true,
  });
  const items = slot.menuItemsFor(rowId, row.values, true);
  const editAction = slot.editAction;
  const values = Object.fromEntries(row.columns.map((c, i) => [c.name, row.values[i]?.value ?? null]));

  return (
    <div className={styles.peek}>
      {(editAction || items.length > 0) && (
        <div className={styles.rowActions}>
          {editAction && (
            <Button size="sm" variant="secondary" onClick={() => slot.openDialog(editAction, rowId, values)}>
              {`${editAction.label || "Edit"}…`}
            </Button>
          )}
          {items.map((item, i) => (
            <Button
              key={i}
              size="sm"
              variant="secondary"
              className={item.destructive ? styles.destructiveAction : undefined}
              onClick={item.onSelect}
            >
              {item.label}
            </Button>
          ))}
        </div>
      )}
      {slot.errorMessage && !slot.dialogOpen && <div className={styles.error}>{slot.errorMessage}</div>}
      {children}
      {slot.dialogNode}
    </div>
  );
}
