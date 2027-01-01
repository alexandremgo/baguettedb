/**
 * The saves of values edited in place, one per cell, each through the action of its cell. A save sends the row's
 * values with the edited one replaced, and shows a Saved toast with an undo. What happened to it is kept under the
 * cell it came from: on its way, or refused and why.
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

/** What a cell saves through: the action, the param of that action it edits, and the column the cell is in. */
export interface CellTarget {
  action: Formula;
  param: FormulaParam;
  column: string;
}

interface CellWritesArgs {
  bdbId: string;
  run: ReturnType<typeof useRunFormula>;
  /** The selection params of a save through the given action on the given row. */
  selection: (action: Formula, rowId: number) => Record<string, unknown>;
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
  selection,
  labelFor,
  loadedAt,
  onSent,
  onSaved,
  onRefused,
}: CellWritesArgs) {
  const { toast } = useToast();
  const revert = useRevertChangeBatch(bdbId);
  const [pending, setPending] = useState<Record<string, PendingWrite>>({});
  const [failures, setFailures] = useState<Record<string, CellFailure>>({});

  // The values loaded again carry what was written (possibly normalized by the action): the answered writes retire.
  const [seenLoadedAt, setSeenLoadedAt] = useState(loadedAt);
  if (loadedAt !== seenLoadedAt) {
    setSeenLoadedAt(loadedAt);
    setPending((writes) => Object.fromEntries(Object.entries(writes).filter(([, write]) => !write.settled)));
  }

  /**
   * Saves `raw` as the row's value of the target's param, through the target's action. The action's other params
   * take the row's own values. Shows the Saved toast with its undo, or says that nothing changed when the action
   * changed no row.
   *
   * Rejects with the reason when a required value ends up empty, or when the server refuses the save.
   */
  async function save(rowId: number, rowValues: Record<string, unknown>, target: CellTarget, raw: string) {
    const { action, param } = target;
    const cell = cellRun(promptParamsOf(action), rowValues, param, raw);
    if (cell.missing) throw new Error(`${labelFor(param.name)} can't be empty`);
    const params = { ...selection(action, rowId), ...cell.params };
    // A promise per save, where the mutation's own callbacks would only answer the latest of several in flight.
    const res = await run.mutateAsync({ ref: action.id, data: { params } });
    const batchId = res.batch_id;
    if (!batchId) {
      toast("Nothing changed");
      return;
    }
    toast("Saved", "success", 6000, {
      label: "Undo",
      onClick: () =>
        revert.mutate(batchId, {
          onError: (err) => toast(err instanceof Error ? err.message : "Undo failed", "error"),
        }),
    });
  }

  /** Saves a cell's value and keeps track of the save under that cell. */
  function commit(rowId: number, rowValues: Record<string, unknown>, target: CellTarget, raw: string) {
    const key = cellKey(rowId, target.column);
    setFailures((all) => without(all, key));
    setPending((writes) => ({ ...writes, [key]: { raw, settled: false } }));
    onSent?.(rowId);
    save(rowId, rowValues, target, raw).then(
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
    save,
    commit,
    pendingRaw: (rowId: number, column: string) => pending[cellKey(rowId, column)]?.raw,
    failure: (rowId: number, column: string) => failures[cellKey(rowId, column)],
    dismissFailure: (rowId: number, column: string) => setFailures((all) => without(all, cellKey(rowId, column))),
  };
}
