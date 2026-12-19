/**
 * Shared interaction machinery for slot-driven display renderings (checklist, cards): resolves the
 * display's slots against the view's attached formulas, runs one-tap deletes with an Undo toast
 * reverting the run's change batch, builds the per-row `⋯` menu (details, seeded edit, unslotted
 * single-row actions, delete), and owns the param/confirm dialog those paths open.
 */

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Column, Value } from "../../api/databases";
import type { Formula } from "../../api/formulas";
import { roleColumn } from "../../api/formulas";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { ChevronLeft } from "../icons";
import type { MenuItem } from "../Menu";
import { useToast } from "../Toast";
import { useRevertChangeBatch, useRunFormula } from "../../hooks/useFormulas";
import { columnPresentation } from "../../utils/columnDisplay";
import { clearDraft } from "../../utils/drafts";
import { isDestructive, promptParamsOf, selectionParams } from "./actions";
import { AddOpenerContext } from "./addOpener";
import { DraftNotice } from "./DraftNotice";
import {
  longTextOf,
  openFormDraft,
  rebaseFormDraft,
  useFormDraftSync,
  type FormDraft,
  type FormFields,
} from "./formDraft";
import { freshRowValues } from "./rowCache";
import { formulaTitle } from "./selectors";
import { FormulaParamForm } from "./FormulaParamForm";
import { buildRunParams, defaultFields, isLongTextParam, missingVisibleRequired, seedFieldsFromRow } from "./params";
import styles from "./slotInteractions.module.css";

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
  /** Whether the view's add dialog is handed to the page for its Actions menu: false for a second rendering of a
   *  view, such as the row actions of its row details. */
  offersAdd?: boolean;
  /** Set for a rendering inside a row's details panel: a form it opens takes the panel's place with a back button. */
  inPanel?: boolean;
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
  offersAdd = true,
  inPanel = false,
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
  // The actions that edit a row: the edit slot's action, and each action that a column names as its edit action.
  const editRefs = new Set([slots.edit, ...(formula.display?.columns ?? []).map((c) => c.edit)]);
  const warnsAsDelete = (action: Formula) => !editRefs.has(action.id) && isDestructive(action);

  // The action whose param/confirm dialog is open, with the rowid it targets (null for add) and
  // the option-select params the seed pre-filled, whose blank entry the dialog drops.
  const [dialog, setDialog] = useState<{
    action: Formula;
    rowId: number | null;
    /** The text of the row the dialog acts on, as its view shows it; null for an add. */
    rowText: string | null;
    destructive: boolean;
    seededSelects: Set<string>;
    /** Set for a dialog with a long-text param: its input is drafted locally and guarded on close. */
    draft: FormDraft | null;
  } | null>(null);
  const [fields, setFields] = useState<FormFields>({});
  // The fields as the dialog opened, to tell whether the person has changed anything since.
  const [openedFields, setOpenedFields] = useState<FormFields>({});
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

  /** The selection params an action run binds, the row this view is opened on being its parent row. */
  function selectionFor(action: Formula, rowId: number | null): Record<string, unknown> {
    return selectionParams(action, rowId, parentRowId);
  }

  /** Shows a toast for a run that wrote a batch of changes, with an Undo button that reverts that batch. */
  function toastWithUndo(message: string, batchId: string) {
    toast(message, "success", 6000, {
      label: "Undo",
      onClick: () =>
        revert.mutate(batchId, {
          onError: (err) => toast(err instanceof Error ? err.message : "Undo failed", "error"),
        }),
    });
  }

  function runDelete(rowId: number) {
    run.mutate(
      {
        ref: deleteAction!.id,
        data: { params: selectionFor(deleteAction!, rowId) },
      },
      {
        onSuccess: (res) => {
          if (res.batch_id) toastWithUndo("Item deleted", res.batch_id);
          else toast("Item deleted", "success");
        },
      },
    );
  }

  /** Whether an action opens a dialog before it runs: it asks for values, or it deletes. */
  function needsDialog(action: Formula): boolean {
    return promptParamsOf(action).length > 0 || warnsAsDelete(action);
  }

  /**
   * Runs an action on a row.
   *
   * - When the action needs a dialog, the dialog opens, filled from the row's values.
   * - Otherwise the action runs at once. When it changed something, a Saved toast offers to undo it. An action
   *   that changed nothing shows no toast.
   */
  function runRowAction(action: Formula, rowId: number, values: Record<string, unknown>) {
    if (needsDialog(action)) {
      openDialog(action, rowId, values);
      return;
    }
    run.mutate(
      { ref: action.id, data: { params: selectionFor(action, rowId) } },
      {
        onSuccess: (res) => {
          if (res.batch_id) toastWithUndo("Saved", res.batch_id);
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
    setOpenedFields(initial);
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
    // An action that edits a row is a correction, not a removal. It skips the delete confirm and the undo
    // warning, even when it rewrites child rows and so has the verb `delete`. This depends on where the display
    // places the action, not on its SQL: an edit could be written to really delete. The delete slot and the other
    // delete-verb row actions are where that belongs, and they keep the warning.
    const destructive = warnsAsDelete(action);
    // A row reads as its title column, or else as its first column.
    const textColumn = roleColumn(formula.display, "title") ?? columns.find((c) => c.name !== "rowid")?.name;
    const text = rowId !== null && textColumn ? seed?.[textColumn] : null;
    const rowText = text == null || text === "" ? null : String(text);
    setDialog({ action, rowId, rowText, destructive, seededSelects, draft: dialogDraft });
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

  /** The values the dialog would be seeded with now, read from the view's rows once loaded again. Null when the
   *  row is not among them (deleted, or on a page not loaded): there is then nothing to compare with. */
  async function currentSeed(action: Formula, rowId: number): Promise<FormFields | null> {
    const values = await freshRowValues(queryClient, bdbId, formula.id, rowId);
    if (!values) return null;
    const prompt = promptParamsOf(action);
    return { ...defaultFields(prompt), ...seedFieldsFromRow(prompt, values) };
  }

  // The selection an add run binds: inside a detail modal, the parent row as :parent_rowid (the
  // new child row doesn't exist yet). Empty for top-level renderings, whose adds are row-free.
  const addSelection: Record<string, unknown> = addAction
    ? selectionFor(addAction, null)
    : {};

  // A top-level view whose page offers its add elsewhere hands the page its add dialog, and drops its own Add button.
  const registerAddOpener = useContext(AddOpenerContext);
  const addInHeader = registerAddOpener !== null && parentRowId == null && offersAdd;
  // The page keeps one opener for as long as the view has an add; it calls the latest openDialog through a ref.
  const openAddRef = useRef<() => void>(() => {});
  useEffect(() => {
    openAddRef.current = () => {
      if (addAction) openDialog(addAction, null);
    };
  });
  const hasAdd = addAction !== undefined;
  useEffect(() => {
    if (!addInHeader || !hasAdd) return;
    registerAddOpener(() => openAddRef.current());
    return () => registerAddOpener(null);
  }, [addInHeader, hasAdd, registerAddOpener]);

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
        onSuccess: (res) => {
          if (dialog.draft) clearDraft(dialog.draft.key);
          closeDialog();
          // A change to a row can be undone from the toast; an add, which has no row yet, shows none.
          if (dialog.rowId != null && res.batch_id) {
            toastWithUndo(dialog.destructive ? "Deleted" : "Saved", res.batch_id);
          }
        },
      },
    );
  }

  /** Builds a row's menu: Details first, then the view's row_actions in their order, then Edit and Delete. An entry of
   *  row_actions that names the detail, edit or delete formula moves it to that place.
   *
   *  omitEdit leaves out the edit slot's entry, for a place that offers the edit on its own. openDetail, when given, is
   *  what Details does in place of opening the row's details plainly. */
  function menuItemsFor(rowId: number, row: Value[], omitEdit = false, openDetail?: () => void): MenuItem[] {
    // The built-in chrome every row carries, keyed by the slot ref a row_actions entry may repeat
    // to position it. A missing entry (no detail, or a viewer without the write slots) stays out
    // wherever it would have gone.
    const builtIn: [string | undefined, MenuItem | null][] = [
      [
        slots.detail,
        hasDetail
          ? { label: "Details", onSelect: openDetail ?? (() => onOpenDetail(rowId)) }
          : null,
      ],
      [
        slots.edit,
        editAction && !omitEdit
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
    const details = builtIn[0][1];
    const refs =
      slots.detail == null || rowMenuRefs.includes(slots.detail) ? rowMenuRefs : [slots.detail, ...rowMenuRefs];
    for (const ref of refs) {
      const chrome = builtIn.find(([slotRef]) => slotRef === ref);
      if (chrome) {
        placed.add(ref);
        if (chrome[1]) items.push(chrome[1]);
        continue;
      }
      const action = canWrite ? bySlot(ref) : undefined;
      if (!action) continue;
      items.push({
        label: needsDialog(action) ? `${formulaTitle(action)}…` : formulaTitle(action),
        destructive: warnsAsDelete(action),
        onSelect: () => runRowAction(action, rowId, rowValues(row)),
      });
    }
    // Built-ins the list left unplaced come last, as a group of their own when the view has actions above them.
    let trailing = true;
    for (const [slotRef, item] of builtIn) {
      if (!item || (slotRef != null && placed.has(slotRef))) continue;
      items.push(
        trailing && items.some((above) => above !== details)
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


  // Whether the form holds anything the person typed or picked since it opened.
  const changed = dialog !== null && JSON.stringify(fields) !== JSON.stringify(openedFields);

  const dialogNode: ReactNode = (
    <Dialog
      open={dialog !== null}
      onClose={closeDialog}
      canClose={() => {
        if (!dirty) return true;
        setConfirmingClose(true);
        return false;
      }}
      // A click beside the panel keeps a changed form open, and shakes it.
      holdOnOutsideClick={() => changed}
      title={dialog ? formulaTitle(dialog.action) : ""}
      side
      headerStart={
        inPanel && (
          <button
            type="button"
            className={styles.backButton}
            aria-label="Back"
            title="Back"
            onClick={requestClose}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
        )
      }
    >
      {dialog && (
        <div
          // The form fills the panel's height, on a phone too: its buttons sit in a bar at the top, and a long
          // text's editor takes the room the other fields leave.
          className={`${styles.dialogForm} ${styles.dialogFormFill}`}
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
          {dialog.rowText && (
            <div className={styles.row}>
              <p className={styles.rowView}>{formulaTitle(formula)}</p>
              <p className={styles.rowText}>{dialog.rowText}</p>
            </div>
          )}
          {dialogParams.length > 0 && (
            <FormulaParamForm
              bdbId={bdbId}
              params={dialogParams}
              values={fields}
              seededSelects={dialog.seededSelects}
              selectionRowId={dialog.rowId}
              fillLongText
              labelFor={labelFor}
              onChange={(name, value) =>
                setFields((prev) => ({ ...prev, [name]: value }))
              }
            />
          )}
          {dialog.destructive && (
            <p className={styles.confirmText}>
              You can undo it right after, from the message that follows.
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
              <>
                {changed && <span className={styles.unsavedMark}>Unsaved changes</span>}
                <Button size="sm" variant="secondary" onClick={requestClose}>
                  Cancel
                </Button>
              </>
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
    addInHeader,
    selectionFor,
    menuItemsFor,
    openDialog,
    runRowAction,
    labelFor,
    dialogOpen: dialog !== null,
    dialogNode,
    errorMessage,
  };
}
