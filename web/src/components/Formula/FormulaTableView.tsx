/**
 * Renders a table-mode view: the plain column grid plus the display config's declared
 * interactions — a quick-add form above the grid when the add action marks params inline (else a
 * `+ Add` dialog button), a trailing per-row `⋯` menu (details, seeded edit,
 * row_actions entries, delete with undo toast), and a row click opening the detail slot. The bulk
 * selection toolbar stays with the parent, which owns the selection state and passes its wiring
 * through.
 */

import { useEffect, useState } from "react";
import type { Column, Value } from "../../api/databases";
import { hiddenColumns, type Formula } from "../../api/formulas";
import { columnPresentation } from "../../utils/columnDisplay";
import { Button } from "../Button";
import { QueryResultTable, type RowSelection } from "../QueryResultTable";
import { promptParamsOf } from "./actions";
import { cellEdits } from "./cells";
import { FormCell } from "./FormCell";
import { InlineCell } from "./InlineCell";
import { quickAddParams } from "./params";
import { QuickAddForm } from "./QuickAddForm";
import { useSlotInteractions } from "./slotInteractions";
import { useCellWrites } from "./useCellWrites";
import styles from "./FormulaTableView.module.css";

interface FormulaTableViewProps {
  bdbId: string;
  /** The view being rendered; its display config names the slots. */
  formula: Formula;
  columns: Column[];
  rows: Value[][];
  /** When `rows` were last loaded: it changes with each load, and only then. */
  loadedAt: number;
  rowIdColumn: number;
  /** Every formula attached to this view, for slot resolution and the row menu. */
  attached: Formula[];
  canWrite: boolean;
  hasDetail: boolean;
  onOpenDetail: (rowId: number) => void;
  /** Bulk-selection wiring from the parent's toolbar, when the display declares a bulk list. */
  selection?: RowSelection;
}

/** How long a row that an edit moved stays highlighted. */
const highlightMs = 2500;

export function FormulaTableView({
  bdbId,
  formula,
  columns,
  rows,
  loadedAt,
  rowIdColumn,
  attached,
  canWrite,
  hasDetail,
  onOpenDetail,
  selection,
}: FormulaTableViewProps) {
  const slot = useSlotInteractions({
    bdbId,
    formula,
    attached,
    canWrite,
    hasDetail,
    onOpenDetail,
    columns,
  });

  const quickAdd = slot.addAction ? quickAddParams(promptParamsOf(slot.addAction)) : null;
  const presentation = columnPresentation(formula.display);

  // The row of the last save and where it stood, to tell whether the save moved it once the server has answered.
  const [watched, setWatched] = useState<{ rowId: number; index: number; settled: boolean } | null>(null);
  const [movedRowId, setMovedRowId] = useState<number | null>(null);

  const indexOfRow = (list: Value[][], rowId: number) => list.findIndex((row) => row[rowIdColumn]?.value === rowId);

  // How each column is edited. A column edits through the action its display entry names, or else through the
  // view's edit action when that action has a param with the column's name.
  const rowActionRefs = formula.display?.slots?.row_actions ?? [];
  const rowActions = canWrite ? attached.filter((f) => rowActionRefs.includes(f.id)) : [];
  const edits =
    rowIdColumn >= 0
      ? cellEdits(
          columns.map((c) => c.name),
          formula.display,
          slot.editAction,
          rowActions,
        )
      : new Map();
  const writes = useCellWrites({
    bdbId,
    run: slot.run,
    selection: slot.selectionFor,
    labelFor: presentation.label,
    loadedAt,
    onSent: (rowId) => setWatched({ rowId, index: indexOfRow(rows, rowId), settled: false }),
    onSaved: (rowId) => setWatched((row) => (row?.rowId === rowId ? { ...row, settled: true } : row)),
    onRefused: () => setWatched(null),
  });

  // A save makes the view load again; a saved row found at another place in that load gets pointed out.
  const [seenLoadedAt, setSeenLoadedAt] = useState(loadedAt);
  if (loadedAt !== seenLoadedAt) {
    setSeenLoadedAt(loadedAt);
    if (watched?.settled) {
      const index = indexOfRow(rows, watched.rowId);
      if (index !== -1 && index !== watched.index) setMovedRowId(watched.rowId);
      setWatched(null);
    }
  }

  useEffect(() => {
    if (movedRowId === null) return;
    const done = window.setTimeout(() => setMovedRowId(null), highlightMs);
    return () => window.clearTimeout(done);
  }, [movedRowId]);

  const valuesOf = (row: Value[]) => Object.fromEntries(columns.map((c, i) => [c.name, row[i]?.value ?? null]));

  return (
    <div className={styles.wrap}>
      {slot.errorMessage && !slot.dialogOpen && (
        <div className={styles.error}>{slot.errorMessage}</div>
      )}

      {slot.addAction && quickAdd && (
        <QuickAddForm
          bdbId={bdbId}
          action={slot.addAction}
          params={quickAdd}
          labelFor={slot.labelFor}
          selection={slot.addSelection}
          run={slot.run}
          onOpenDialog={(typed) => slot.openDialog(slot.addAction!, null, typed)}
        />
      )}
      {slot.addAction && !quickAdd && !slot.addInHeader && (
        <div className={styles.addBar}>
          <Button size="sm" variant="secondary" onClick={() => slot.openDialog(slot.addAction!, null)}>
            + Add
          </Button>
        </div>
      )}

      <QueryResultTable
        result={{ columns, rows, affected_row_count: 0 }}
        emptyMessage="No rows match."
        hideRowIdColumn
        hiddenColumnNames={hiddenColumns(formula.display)}
        presentation={presentation}
        highlightedRowId={movedRowId ?? undefined}
        editableColumnNames={edits.size > 0 ? new Set(edits.keys()) : undefined}
        selection={selection}
        cellOverride={
          edits.size > 0
            ? (row, colIndex, columnName, usual) => {
                const edit = edits.get(columnName);
                const rowId = row[rowIdColumn]?.value;
                if (!edit || typeof rowId !== "number") return undefined;
                const values = valuesOf(row);
                if (edit.kind === "form") {
                  return (
                    <FormCell
                      label={presentation.label(columnName)}
                      onOpen={() => slot.runRowAction(edit.action, rowId, values)}
                    >
                      {usual()}
                    </FormCell>
                  );
                }
                const { action, param } = edit;
                return (
                  <InlineCell
                    bdbId={bdbId}
                    param={param}
                    label={presentation.label(columnName)}
                    format={presentation.format(columnName)}
                    value={row[colIndex]?.value ?? null}
                    // The column can show something else than the param's value, when the two have different names.
                    editValue={param.name in values ? values[param.name] : undefined}
                    rowId={rowId}
                    pendingRaw={writes.pendingRaw(rowId, columnName)}
                    failure={writes.failure(rowId, columnName)}
                    onCommit={(raw) => writes.commit(rowId, values, { action, param, column: columnName }, raw)}
                    onDismissFailure={() => writes.dismissFailure(rowId, columnName)}
                  />
                );
              }
            : undefined
        }
        rowClick={
          hasDetail && rowIdColumn >= 0 ? { rowIdColumn, onOpen: onOpenDetail } : undefined
        }
        rowMenu={rowIdColumn >= 0 ? { rowIdColumn, itemsFor: slot.menuItemsFor } : undefined}
      />

      {slot.dialogNode}
    </div>
  );
}
