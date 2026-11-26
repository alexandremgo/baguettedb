/**
 * The saves of values edited in place, one per cell, through a view's edit action: each sends the row's values
 * with the edited one replaced, shows a Saved toast with an undo, and keeps what happened to it — on its way, or
 * refused and why — under the cell it came from.
 */

import { useState } from "react";
import type { Formula, FormulaParam } from "../../api/formulas";
import { useRevertChangeBatch, type useRunFormula } from "../../hooks/useFormulas";
import { useToast } from "../Toast";
import { promptParamsOf } from "./actions";
import { cellKey, cellRun } from "./cells";
import type { CellFailure } from "./InlineCell";

/** A write on its way: what was entered, and whether the server has answered. Once it has, the entry stays until
 *  the values are loaded again, so the cell never falls back on the old value in between. */
interface PendingWrite {
  raw: string;
  settled: boolean;
}

interface CellWritesArgs {
  bdbId: string;
  run: ReturnType<typeof useRunFormula>;
  /** The action the cells write through; without one nothing is saved. */
  editAction: Formula | undefined;
  /** The selection params of a save on the given row. */
  selection: (rowId: number) => Record<string, unknown>;
  /** The name a param shows under, for the message of a refused save. */
  labelFor: (name: string) => string;
  /** When the values the cells show were last loaded: it changes with each load, and only then. */
  loadedAt: number;
  /** Called as a save leaves, once it is saved, and when it is refused, with its row. */
  onSent?: (rowId: number) => void;
  onSaved?: (rowId: number) => void;
  onRefused?: (rowId: number) => void;
}

/** `record` without the entry under `key`. */
function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));
}

export function useCellWrites({
  bdbId,
  run,
  editAction,
  selection,
  labelFor,
  loadedAt,
  onSent,
  onSaved,
  onRefused,
}: CellWritesArgs) {
  const { toast } = useToast();
  const revert = useRevertChangeBatch(bdbId);
  const editParams = editAction ? promptParamsOf(editAction) : [];
  const [pending, setPending] = useState<Record<string, PendingWrite>>({});
  const [failures, setFailures] = useState<Record<string, CellFailure>>({});

  // The values loaded again carry what was written (possibly normalized by the action): the answered writes retire.
  const [seenLoadedAt, setSeenLoadedAt] = useState(loadedAt);
  if (loadedAt !== seenLoadedAt) {
    setSeenLoadedAt(loadedAt);
    setPending((writes) => Object.fromEntries(Object.entries(writes).filter(([, write]) => !write.settled)));
  }

  /**
   * Saves `raw` as the row's value of `param`, the action's other params taking the row's own values, and shows the
   * Saved toast with its undo.
   *
   * Rejects with the reason when a required value ends up empty, or when the server refuses the save.
   */
  async function save(rowId: number, rowValues: Record<string, unknown>, param: FormulaParam, raw: string) {
    if (!editAction) return;
    const cell = cellRun(editParams, rowValues, param, raw);
    if (cell.missing) throw new Error(`${labelFor(param.name)} can't be empty`);
    const params = { ...selection(rowId), ...cell.params };
    // A promise per save, where the mutation's own callbacks would only answer the latest of several in flight.
    const res = await run.mutateAsync({ ref: editAction.id, data: { params } });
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
  }

  /** Saves a cell's value and keeps track of the save under that cell. */
  function commit(rowId: number, rowValues: Record<string, unknown>, param: FormulaParam, raw: string) {
    const key = cellKey(rowId, param.name);
    setFailures((all) => without(all, key));
    setPending((writes) => ({ ...writes, [key]: { raw, settled: false } }));
    onSent?.(rowId);
    save(rowId, rowValues, param, raw).then(
      () => {
        setPending((writes) => (writes[key] ? { ...writes, [key]: { ...writes[key], settled: true } } : writes));
        onSaved?.(rowId);
      },
      (err: unknown) => {
        setPending((writes) => without(writes, key));
        onRefused?.(rowId);
        setFailures((all) => ({
          ...all,
          [key]: { raw, message: err instanceof Error ? err.message : "Couldn't save" },
        }));
      },
    );
  }

  return {
    editParams,
    save,
    commit,
    pendingRaw: (rowId: number, column: string) => pending[cellKey(rowId, column)]?.raw,
    failure: (rowId: number, column: string) => failures[cellKey(rowId, column)],
    dismissFailure: (rowId: number, column: string) => setFailures((all) => without(all, cellKey(rowId, column))),
  };
}
