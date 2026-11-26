/**
 * Shared interaction machinery for slot-driven display renderings (checklist, cards): resolves the
 * display's slots against the view's attached formulas, runs one-tap deletes with an Undo toast
 * reverting the run's change batch, builds the per-row `⋯` menu (details, seeded edit, unslotted
 * single-row actions, delete), and owns the param/confirm dialog those paths open.
 */

import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Column, Value } from "../../api/databases";
import type { Formula, FormulaRunResult } from "../../api/formulas";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import type { MenuItem } from "../Menu";
import { useToast } from "../Toast";
import { useRevertChangeBatch, useRunFormula } from "../../hooks/useFormulas";
import { columnPresentation } from "../../utils/columnDisplay";
import { clearDraft } from "../../utils/drafts";
import { isDestructive, promptParamsOf } from "./actions";
import { DraftNotice } from "./DraftNotice";
import {
  longTextOf,
  openFormDraft,
  rebaseFormDraft,
  useFormDraftSync,
  type FormDraft,
  type FormFields,
} from "./formDraft";
import { formulaTitle } from "./selectors";
import { FormulaParamForm } from "./FormulaParamForm";
import { buildRunParams, defaultFields, isLongTextParam, missingVisibleRequired, seedFieldsFromRow } from "./params";
import styles from "./slotInteractions.module.css";

/** A view's cached run: one result, or the pages of a paginated one. */
type CachedRun = FormulaRunResult | { pages: FormulaRunResult[] };

interface SlotInteractionsArgs {
  bdbId: string;
  /** The view being rendered; its display config names the slots. */
  formula: Formula;
  /** Every formula attached to the view, for slot resolution and the row menu. */
  attached: Formula[];
  canWrite: boolean;
  hasDetail: boolean;
  onOpenDetail: (rowId: number) => void;
  columns: Column[];
  /** Set when this rendering lives inside a row-detail modal: the parent row the modal is scoped
   *  to. Slotted actions declaring :parent_rowid receive it — the add slot must, so inserts land
   *  in that row's children; the row-bound slots may. */
  parentRowId?: number | null;
}

export function useSlotInteractions({
  bdbId,
  formula,
  attached,
  canWrite,
  hasDetail,
  onOpenDetail,
  columns,
  parentRowId,
}: SlotInteractionsArgs) {
  const run = useRunFormula(bdbId);
  const revert = useRevertChangeBatch(bdbId);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const slots = formula.display?.slots ?? {};
  // A form opened from this view names its fields as the view names its columns.
  const labelFor = columnPresentation(formula.display).label;
  const bySlot = (ref?: string) =>
    ref ? attached.find((f) => f.id === ref) : undefined;
  const addAction = canWrite ? bySlot(slots.add) : undefined;
  const toggleAction = canWrite ? bySlot(slots.toggle) : undefined;
  const editAction = canWrite ? bySlot(slots.edit) : undefined;
  const deleteAction = canWrite ? bySlot(slots.delete) : undefined;
  const reorderAction = canWrite ? bySlot(slots.reorder) : undefined;
  const moveAction = canWrite ? bySlot(slots.move) : undefined;
  // The declared row_actions list is the per-row menu's order: authored actions in place, and the
  // edit, delete, or detail formula named there placing that built-in entry. An attached action
  // named nowhere in the display renders nothing.
  const rowMenuRefs = slots.row_actions ?? [];

  // The action whose param/confirm dialog is open, with the rowid it targets (null for add) and
  // the option-select params the seed pre-filled, whose blank entry the dialog drops.
  const [dialog, setDialog] = useState<{
    action: Formula;
    rowId: number | null;
    destructive: boolean;
    seededSelects: Set<string>;
    /** Set for a dialog with a long-text param: its input is drafted locally and guarded on close. */
    draft: FormDraft | null;
  } | null>(null);
  const [fields, setFields] = useState<FormFields>({});
  const [confirmingClose, setConfirmingClose] = useState(false);
  // What the dialog would be seeded with now, set when a save finds the row changed since the dialog opened: the
  // save then waits for a choice between the two versions.
  const [conflict, setConflict] = useState<FormFields | null>(null);
  const [checking, setChecking] = useState(false);
  // Long text given up for the row's current version, kept so it can still be copied.
  const [setAside, setSetAside] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Counts the dialogs opened and closed, so a check that outlives its dialog can tell.
  const dialogGeneration = useRef(0);

  const draft = dialog?.draft ?? null;
  const dirty = useFormDraftSync(draft, fields);

  function rowValues(row: Value[]): Record<string, unknown> {
    return Object.fromEntries(
      columns.map((c, i) => [c.name, row[i]?.value ?? null]),
    );
  }

  /** Selection params an action run binds: the tapped row as :rowid, plus — inside a detail
   *  modal — the parent row as :parent_rowid when the action declares it. The run engine rejects
   *  undeclared params, so :parent_rowid is only sent to actions that ask for it. */
  function selectionFor(
    action: Formula,
    rowId: number | null,
  ): Record<string, unknown> {
    const selection: Record<string, unknown> =
      rowId != null ? { rowid: rowId } : {};
    if (
      parentRowId != null &&
      action.params.some((p) => p.name === "parent_rowid")
    ) {
      selection.parent_rowid = parentRowId;
    }
    return selection;
  }

  function runDelete(rowId: number) {
    run.mutate(
      {
        ref: deleteAction!.id,
        data: { params: selectionFor(deleteAction!, rowId) },
      },
      {
        onSuccess: (res) => {
          const batchId = res.batch_id;
          toast("Item deleted", "default", 6000, {
            label: "Undo",
            onClick: () => {
              if (batchId) {
                revert.mutate(batchId, {
                  onError: (err) =>
                    toast(
                      err instanceof Error ? err.message : "Undo failed",
                      "error",
                    ),
                });
              }
            },
          });
        },
      },
    );
  }

  function openDialog(
    action: Formula,
    rowId: number | null,
    seed?: Record<string, unknown>,
  ) {
    run.reset();
    // The params' declared defaults pre-fill first, so an untouched add dialog shows exactly what an
    // omitting run binds; a row seed (an edit, a row action) then wins for every field it carries,
    // leaving the defaults on the fields the row says nothing about.
    const prompt = promptParamsOf(action);
    const seeded = seed
      ? { ...defaultFields(prompt), ...seedFieldsFromRow(prompt, seed) }
      : defaultFields(prompt);
    // A dialog holding long text reopens on the draft an earlier session left for the same action and row.
    let dialogDraft: FormDraft | null = null;
    let initial = seeded;
    if (prompt.some(isLongTextParam)) {
      const key = [bdbId, action.id, rowId ?? "new", parentRowId ?? ""].join(":");
      ({ draft: dialogDraft, initial } = openFormDraft(key, seeded));
    }
    setFields(initial);
    resetDialogPrompts();
    // A select pre-filled with a valid option drops its blank entry: the blank could only mean
    // "unchanged" (seeded) or "the default" (defaulted) — both already expressed by the selected
    // value. Un-pre-filled selects keep it, their blank carrying real meaning (any).
    const seededSelects = new Set(
      prompt
        .filter((p) => {
          const raw = seeded[p.name]?.raw;
          return (
            raw != null && (p.options?.some((o) => o.value === raw) ?? false)
          );
        })
        .map((p) => p.name),
    );
    // An edit-slot action is treated as a correction, not a removal, so it skips the delete confirm
    // and undo warning even when it rewrites owned children and so derives verb `delete`. This keys
    // on slot placement, not the SQL — an edit could be authored to genuinely delete; the delete slot
    // and delete-verb row actions are where that intent belongs, and they keep the warning.
    const destructive = action.id !== editAction?.id && isDestructive(action);
    setDialog({ action, rowId, destructive, seededSelects, draft: dialogDraft });
  }

  function resetDialogPrompts() {
    dialogGeneration.current += 1;
    setConfirmingClose(false);
    setConflict(null);
    setChecking(false);
    setSetAside(null);
    setCopied(false);
  }

  function closeDialog() {
    setDialog(null);
    resetDialogPrompts();
  }

  /** Closes the dialog, or asks first while it holds unsaved long text. Returns whether it closed. */
  function requestClose(): boolean {
    if (dirty) {
      setConfirmingClose(true);
      return false;
    }
    closeDialog();
    return true;
  }

  function discardAndClose() {
    if (draft) clearDraft(draft.key);
    closeDialog();
  }

  /** Returns the form to `current` and counts it as unchanged from there. With keepMine, the long text given up
   *  stays one tap away to copy. */
  function takeCurrentVersion(current: FormFields, keepMine: boolean) {
    if (!dialog || !draft) return;
    setSetAside(keepMine ? longTextOf(promptParamsOf(dialog.action), fields) : null);
    setCopied(false);
    setFields(current);
    setDialog({ ...dialog, draft: rebaseFormDraft(draft, current) });
    setConflict(null);
  }

  /** Keeps a restored draft as the form's input, and stops asking about it. */
  function keepRestoredDraft() {
    if (!dialog || !draft) return;
    setDialog({ ...dialog, draft: { ...draft, restored: false, stale: false } });
  }

  /** The values the dialog would be seeded with now, read from the view's rows once refetched. Null when the row
   *  is not among them (deleted, or on a page not loaded): there is then nothing to compare with. */
  async function currentSeed(action: Formula, rowId: number): Promise<FormFields | null> {
    const queryKeys = [
      ["formula-run", bdbId, formula.id],
      ["formula-detail", bdbId, formula.id],
    ];
    await Promise.all(queryKeys.map((queryKey) => queryClient.refetchQueries({ queryKey, type: "active" })));
    for (const queryKey of queryKeys) {
      for (const [, cached] of queryClient.getQueriesData<CachedRun>({ queryKey })) {
        const pages = !cached ? [] : "pages" in cached ? cached.pages : [cached];
        for (const page of pages) {
          const rowIdIndex = page.columns.findIndex((c) => c.name === "rowid");
          const row = page.rows.find((r) => r[rowIdIndex]?.value === rowId);
          if (!row) continue;
          const values = Object.fromEntries(page.columns.map((c, i) => [c.name, row[i]?.value ?? null]));
          const prompt = promptParamsOf(action);
          return { ...defaultFields(prompt), ...seedFieldsFromRow(prompt, values) };
        }
      }
    }
    return null;
  }

  // The selection an add run binds: inside a detail modal, the parent row as :parent_rowid (the
  // new child row doesn't exist yet). Empty for top-level renderings, whose adds are row-free.
  const addSelection: Record<string, unknown> = addAction
    ? selectionFor(addAction, null)
    : {};

  /** Runs the dialog's action. A long-text edit of a row first checks the row is still as the dialog found it,
   *  and holds the save for a choice when it is not; overwrite skips that check, the choice being made. */
  async function runDialog(overwrite = false) {
    if (!dialog || missingDialogRequired || checking) return;
    if (!overwrite && dialog.draft && dialog.rowId != null) {
      const generation = dialogGeneration.current;
      setChecking(true);
      const current = await currentSeed(dialog.action, dialog.rowId);
      if (generation !== dialogGeneration.current) return;
      setChecking(false);
      if (current && JSON.stringify(current) !== dialog.draft.baseline) {
        setConflict(current);
        return;
      }
    }
    const params = {
      ...selectionFor(dialog.action, dialog.rowId),
      ...buildRunParams(promptParamsOf(dialog.action), fields),
    };
    run.mutate(
      { ref: dialog.action.id, data: { params } },
      {
        onSuccess: () => {
          if (dialog.draft) clearDraft(dialog.draft.key);
          closeDialog();
        },
      },
    );
  }

  function menuItemsFor(rowId: number, row: Value[]): MenuItem[] {
    // The built-in chrome every row carries, keyed by the slot ref a row_actions entry may repeat
    // to position it. A missing entry (no detail, or a viewer without the write slots) stays out
    // wherever it would have gone.
    const builtIn: [string | undefined, MenuItem | null][] = [
      [
        slots.detail,
        hasDetail
          ? { label: "Details", onSelect: () => onOpenDetail(rowId) }
          : null,
      ],
      [
        slots.edit,
        editAction
          ? {
              // The slot's authored label names what the edit touches ("Edit line…"), which matters
              // when the menu also carries edit-ish row actions; a label-less slot keeps the generic
              // verb, not the slug.
              label: `${editAction.label || "Edit"}…`,
              onSelect: () => openDialog(editAction, rowId, rowValues(row)),
            }
          : null,
      ],
      [
        slots.delete,
        deleteAction
          ? {
              label: deleteAction.label || "Delete",
              destructive: true,
              onSelect: () => runDelete(rowId),
            }
          : null,
      ],
    ];

    const items: MenuItem[] = [];
    const placed = new Set<string>();
    for (const ref of rowMenuRefs) {
      const chrome = builtIn.find(([slotRef]) => slotRef === ref);
      if (chrome) {
        placed.add(ref);
        if (chrome[1]) items.push(chrome[1]);
        continue;
      }
      const action = canWrite ? bySlot(ref) : undefined;
      if (!action) continue;
      const needsDialog =
        promptParamsOf(action).length > 0 || isDestructive(action);
      items.push({
        label: needsDialog ? `${formulaTitle(action)}…` : formulaTitle(action),
        destructive: isDestructive(action),
        onSelect: () =>
          needsDialog
            ? openDialog(action, rowId, rowValues(row))
            : run.mutate({
                ref: action.id,
                data: { params: selectionFor(action, rowId) },
              }),
      });
    }
    // Built-ins the list left unplaced trail it as their own group.
    let trailing = true;
    for (const [slotRef, item] of builtIn) {
      if (!item || (slotRef != null && placed.has(slotRef))) continue;
      items.push(
        trailing && items.length > 0
          ? { ...item, separatorBefore: true }
          : item,
      );
      trailing = false;
    }
    return items;
  }

  const errorMessage = run.error instanceof Error ? run.error.message : null;
  const dialogParams = dialog ? promptParamsOf(dialog.action) : [];
  // Submitting waits for every visible required field, exactly what the server will demand — a
  // hidden one doesn't count, since the run doesn't require it while its condition is off.
  const missingDialogRequired = missingVisibleRequired(dialogParams, fields);

  const dialogNode: ReactNode = (
    <Dialog
      open={dialog !== null}
      onClose={closeDialog}
      canClose={() => {
        if (!dirty) return true;
        setConfirmingClose(true);
        return false;
      }}
      title={dialog ? formulaTitle(dialog.action) : ""}
      className={draft ? styles.longTextDialog : undefined}
    >
      {dialog && (
        <div
          className={styles.dialogForm}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void runDialog(conflict !== null);
            }
          }}
        >
          {draft?.restored && !draft.stale && (
            <DraftNotice
              actions={
                <Button size="sm" variant="ghost" onClick={() => takeCurrentVersion(draft.seeded, false)}>
                  Discard draft
                </Button>
              }
            >
              Restored your unsaved draft.
            </DraftNotice>
          )}
          {draft?.restored && draft.stale && (
            <DraftNotice
              actions={
                <>
                  <Button size="sm" variant="ghost" onClick={() => takeCurrentVersion(draft.seeded, true)}>
                    Use the current version
                  </Button>
                  <Button size="sm" variant="secondary" onClick={keepRestoredDraft}>
                    Keep my draft
                  </Button>
                </>
              }
            >
              This is your unsaved draft. The row has changed since you wrote it.
            </DraftNotice>
          )}
          {setAside !== null && setAside !== "" && (
            <DraftNotice
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  // The answer shows on the button itself: a toast would sit behind the dialog.
                  onClick={() =>
                    navigator.clipboard
                      .writeText(setAside)
                      .then(() => setCopied(true))
                      .catch(() => toast("Couldn't copy", "error"))
                  }
                >
                  {copied ? "Copied" : "Copy my text"}
                </Button>
              }
            >
              Your text was set aside.
            </DraftNotice>
          )}
          {dialogParams.length > 0 && (
            <FormulaParamForm
              bdbId={bdbId}
              params={dialogParams}
              values={fields}
              seededSelects={dialog.seededSelects}
              selectionRowId={dialog.rowId}
              labelFor={labelFor}
              onChange={(name, value) =>
                setFields((prev) => ({ ...prev, [name]: value }))
              }
            />
          )}
          {dialog.destructive && (
            <p className={styles.confirmText}>
              This can’t be undone from here once confirmed.
            </p>
          )}
          {errorMessage && <div className={styles.error}>{errorMessage}</div>}
          <div className={styles.dialogActions}>
            {conflict ? (
              <>
                <span className={styles.unsavedText}>This row changed while you were editing.</span>
                <Button size="sm" variant="ghost" onClick={() => setConflict(null)}>
                  Keep editing
                </Button>
                <Button size="sm" variant="secondary" onClick={() => takeCurrentVersion(conflict, true)}>
                  Use the current version
                </Button>
              </>
            ) : confirmingClose ? (
              <>
                <span className={styles.unsavedText}>You have unsaved changes.</span>
                <Button size="sm" variant="ghost" onClick={() => setConfirmingClose(false)}>
                  Keep editing
                </Button>
                <Button size="sm" variant="secondary" onClick={discardAndClose}>
                  Discard
                </Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" onClick={requestClose}>
                Cancel
              </Button>
            )}
            <Button
              size="sm"
              variant={dialog.destructive ? "destructive" : "primary"}
              loading={run.isPending || checking}
              disabled={missingDialogRequired}
              onClick={() => void runDialog(conflict !== null)}
            >
              {conflict ? "Save mine" : dialog.rowId != null ? "Save" : "Add"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );

  return {
    run,
    addAction,
    toggleAction,
    editAction,
    deleteAction,
    reorderAction,
    moveAction,
    addSelection,
    selectionFor,
    menuItemsFor,
    openDialog,
    labelFor,
    dialogOpen: dialog !== null,
    dialogNode,
    errorMessage,
  };
}
