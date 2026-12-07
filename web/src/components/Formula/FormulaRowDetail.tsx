/**
 * Shows a clicked row's detail in a modal: runs the parent view's row-detail formula with the
 * row's rowid and renders the result. A detail view carrying its own display config renders
 * interactively (a checklist or card grid of the row's children, with the parent row bound as
 * :parent_rowid to slotted actions declaring it); otherwise a single row renders as a record card
 * (field: value) and several rows as a table. Stays mounted with rowId=null while closed so the
 * run only fires on a click. An interactive detail filling its own detail slot renders this
 * component recursively — each drill level stacks its dialog in the browser top layer.
 */

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Formula } from "../../api/formulas";
import { roleColumn, runFormula } from "../../api/formulas";
import { columnPresentation } from "../../utils/columnDisplay";
import { Dialog } from "../Dialog";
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
import { initialWindowOf, type DayWindow } from "../../utils/calendar";
import styles from "./FormulaRowDetail.module.css";

interface FormulaRowDetailProps {
  bdbId: string;
  formula: Formula;
  rowId: number | null;
  onClose: () => void;
  /** Whether the member can run the detail's slotted mutations; null while the bdb loads. */
  canWrite: boolean | null;
  /** Lets a single row's fields be edited in place, through the opening view's edit action. */
  edit?: RecordEdit;
  /** How many details this one was opened from: 0 for a row of a view. Each level sits a step further in. */
  depth?: number;
}

/** The class stepping a nested detail inward, by depth; levels past the last share its step. */
const depthClasses = [undefined, styles.depth1, styles.depth2, styles.depth3];

export function FormulaRowDetail({ bdbId, formula, rowId, onClose, canWrite, edit, depth = 0 }: FormulaRowDetailProps) {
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
  const childRow = result?.rows.find((row) => row[rowIdColumn]?.value === childRowId);
  const childEdit: RecordEdit | undefined =
    childEditAction && childRowId !== null
      ? {
          viewId: formula.id,
          action: childEditAction,
          rowValues: childRow ? Object.fromEntries(columns.map((c, i) => [c.name, childRow[i]?.value ?? null])) : null,
          parentRowId: rowId,
        }
      : undefined;

  return (
    <Dialog
      open={rowId !== null}
      onClose={onClose}
      title={formulaTitle(formula)}
      className={[
        styles.detail,
        depthClasses[Math.min(depth, depthClasses.length - 1)],
        editsLongText ? styles.writingRoom : undefined,
      ]
        .filter(Boolean)
        .join(" ")}
      fillHeight
      // An edit in progress is saved first; the dialog closes once it is.
      canClose={() => recordRef.current?.leave(onClose) ?? true}
    >
      {query.isLoading && <SkeletonRows count={2} />}
      {errorMessage && <div className={styles.error}>{errorMessage}</div>}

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

      {childView && (
        <FormulaRowDetail
          bdbId={bdbId}
          formula={childView}
          rowId={childRowId}
          onClose={() => setChildRowId(null)}
          canWrite={canWrite}
          edit={childEdit}
          depth={depth + 1}
        />
      )}
    </Dialog>
  );
}
