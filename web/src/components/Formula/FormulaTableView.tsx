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
import { hiddenColumns, type Formula, type FormulaParam } from "../../api/formulas";
import { columnPresentation } from "../../utils/columnDisplay";
import { useRevertChangeBatch } from "../../hooks/useFormulas";
import { Button } from "../Button";
import { QueryResultTable, type RowSelection } from "../QueryResultTable";
import { useToast } from "../Toast";
import { promptParamsOf } from "./actions";
import { cellKey, cellRun, editsInCell } from "./cells";
import { type CellFailure, InlineCell } from "./InlineCell";
import { quickAddParams } from "./params";
import { QuickAddForm } from "./QuickAddForm";
import { useSlotInteractions } from "./slotInteractions";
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

/** A cell's write on its way: what was entered, and whether the server has answered. Once it has, the entry stays
 *  until the rows are loaded again, so the cell never falls back on the old value in between. */
interface PendingWrite {
  raw: string;
  settled: boolean;
}

/** How long a row that an edit moved stays highlighted. */
const highlightMs = 2500;

/** `record` without the entry under `key`. */
function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));
}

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

  // A column edits in place when the edit action has a same-named param holding one scalar value: the cell
  // then writes through that param, with every other param seeded from the row as the edit dialog seeds them.
  const { toast } = useToast();
  const revert = useRevertChangeBatch(bdbId);
  const editAction = slot.editAction;
  const editParams = editAction ? promptParamsOf(editAction) : [];
  const cellParams = new Map(editParams.filter(editsInCell).map((p) => [p.name, p]));
  const [pending, setPending] = useState<Record<string, PendingWrite>>({});
  const [failures, setFailures] = useState<Record<string, CellFailure>>({});
  // The row of the last save and where it stood, to tell whether the save moved it once the server has answered.
  const [watched, setWatched] = useState<{ rowId: number; index: number; settled: boolean } | null>(null);
  const [movedRowId, setMovedRowId] = useState<number | null>(null);

  const indexOfRow = (list: Value[][], rowId: number) => list.findIndex((row) => row[rowIdColumn]?.value === rowId);

  // A save makes the view load again. The rows of that load carry the written values (possibly normalized by the
  // action), so the answered writes retire; and a saved row found at another place gets pointed out.
  const [seenLoadedAt, setSeenLoadedAt] = useState(loadedAt);
  if (loadedAt !== seenLoadedAt) {
    setSeenLoadedAt(loadedAt);
    setPending((writes) => Object.fromEntries(Object.entries(writes).filter(([, write]) => !write.settled)));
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

  function commitCell(rowId: number, row: Value[], param: FormulaParam, raw: string) {
    if (!editAction) return;
    const key = cellKey(rowId, param.name);
    const rowValues = Object.fromEntries(columns.map((c, i) => [c.name, row[i]?.value ?? null]));
    const run = cellRun(editParams, rowValues, param, raw);
    if (run.missing) {
      setFailures((all) => ({ ...all, [key]: { raw, message: `${presentation.label(param.name)} can't be empty` } }));
      return;
    }
    setFailures((all) => without(all, key));
    setPending((writes) => ({ ...writes, [key]: { raw, settled: false } }));
    setWatched({ rowId, index: indexOfRow(rows, rowId), settled: false });
    // A promise per save, where the mutation's own callbacks would only answer the latest of several in flight.
    const params = { ...slot.selectionFor(editAction, rowId), ...run.params };
    slot.run.mutateAsync({ ref: editAction.id, data: { params } }).then(
      (res) => {
        setPending((writes) => (writes[key] ? { ...writes, [key]: { ...writes[key], settled: true } } : writes));
        setWatched((row) => (row?.rowId === rowId ? { ...row, settled: true } : row));
        const batchId = res.batch_id;
        toast("Saved", "default", 6000, {
          label: "Undo",
          onClick: () => {
            if (batchId) {
              revert.mutate(batchId, {
                onError: (err) => toast(err instanceof Error ? err.message : "Undo failed", "error"),
              });
            }
          },
        });
      },
      (err: unknown) => {
        setPending((writes) => without(writes, key));
        setWatched(null);
        setFailures((all) => ({
          ...all,
          [key]: { raw, message: err instanceof Error ? err.message : "Couldn't save" },
        }));
      },
    );
  }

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
      {slot.addAction && !quickAdd && (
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
        editableColumnNames={rowIdColumn >= 0 ? new Set(cellParams.keys()) : undefined}
        selection={selection}
        cellOverride={
          rowIdColumn >= 0 && cellParams.size > 0
            ? (row, colIndex, columnName) => {
                const param = cellParams.get(columnName);
                const rowId = row[rowIdColumn]?.value;
                if (!param || typeof rowId !== "number") return undefined;
                return (
                  <InlineCell
                    bdbId={bdbId}
                    param={param}
                    label={presentation.label(columnName)}
                    format={presentation.format(columnName)}
                    value={row[colIndex]?.value ?? null}
                    rowId={rowId}
                    pendingRaw={pending[cellKey(rowId, columnName)]?.raw}
                    failure={failures[cellKey(rowId, columnName)]}
                    onCommit={(raw) => commitCell(rowId, row, param, raw)}
                    onDismissFailure={() => setFailures((all) => without(all, cellKey(rowId, columnName)))}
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
