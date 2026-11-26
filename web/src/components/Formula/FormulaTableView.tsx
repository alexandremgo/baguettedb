/**
 * Renders a table-mode view: the plain column grid plus the display config's declared
 * interactions — a quick-add form above the grid when the add action marks params inline (else a
 * `+ Add` dialog button), a trailing per-row `⋯` menu (details, seeded edit,
 * row_actions entries, delete with undo toast), and a row click opening the detail slot. The bulk
 * selection toolbar stays with the parent, which owns the selection state and passes its wiring
 * through.
 */

import { useState } from "react";
import type { Column, Value } from "../../api/databases";
import { hiddenColumns, type Formula, type FormulaParam } from "../../api/formulas";
import { columnPresentation } from "../../utils/columnDisplay";
import { useRevertChangeBatch } from "../../hooks/useFormulas";
import { Button } from "../Button";
import { QueryResultTable, type RowSelection } from "../QueryResultTable";
import { useToast } from "../Toast";
import { promptParamsOf } from "./actions";
import { InlineCell } from "./InlineCell";
import {
  buildRunParams,
  defaultFields,
  isLongTextParam,
  missingVisibleRequired,
  quickAddParams,
  seedFieldsFromRow,
} from "./params";
import { QuickAddForm } from "./QuickAddForm";
import { useSlotInteractions } from "./slotInteractions";
import styles from "./FormulaTableView.module.css";

interface FormulaTableViewProps {
  bdbId: string;
  /** The view being rendered; its display config names the slots. */
  formula: Formula;
  columns: Column[];
  rows: Value[][];
  rowIdColumn: number;
  /** Every formula attached to this view, for slot resolution and the row menu. */
  attached: Formula[];
  canWrite: boolean;
  hasDetail: boolean;
  onOpenDetail: (rowId: number) => void;
  /** Bulk-selection wiring from the parent's toolbar, when the display declares a bulk list. */
  selection?: RowSelection;
}

/** Whether a param edits in a cell: one scalar value. A group, a multi-select and long text need the dialog. */
function editsInCell(param: FormulaParam): boolean {
  return param.type !== "group" && !param.multiple && !isLongTextParam(param);
}

export function FormulaTableView({
  bdbId,
  formula,
  columns,
  rows,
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
  const [pending, setPending] = useState<{ rowId: number; column: string; raw: string } | null>(null);
  // The refetched rows carry the written value (possibly normalized by the action), so the pending one retires.
  const [seenRows, setSeenRows] = useState(rows);
  if (rows !== seenRows) {
    setSeenRows(rows);
    setPending(null);
  }

  function commitCell(rowId: number, row: Value[], param: FormulaParam, raw: string) {
    if (!editAction) return;
    const rowValues = Object.fromEntries(columns.map((c, i) => [c.name, row[i]?.value ?? null]));
    const fields = {
      ...defaultFields(editParams),
      ...seedFieldsFromRow(editParams, rowValues),
      [param.name]: { raw },
    };
    if (missingVisibleRequired(editParams, fields)) {
      toast(`${presentation.label(param.name)} can't be empty`, "error");
      return;
    }
    setPending({ rowId, column: param.name, raw });
    slot.run.mutate(
      {
        ref: editAction.id,
        data: { params: { ...slot.selectionFor(editAction, rowId), ...buildRunParams(editParams, fields) } },
      },
      {
        onSuccess: (res) => {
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
        onError: () => setPending(null),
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
                    pendingRaw={
                      pending && pending.rowId === rowId && pending.column === columnName ? pending.raw : undefined
                    }
                    onCommit={(raw) => commitCell(rowId, row, param, raw)}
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
