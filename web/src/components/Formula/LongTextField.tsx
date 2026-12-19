/**
 * A long text value of a record, edited where it is read: a click puts the editor in its place, and leaving the
 * editor saves, once. While it is being written the text is kept as a draft in the browser, dropped when the save
 * goes through. A save that finds the value changed since the editor opened waits for a choice between the two
 * texts; a save that is refused leaves the editor open with the reason.
 */

import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import type { FormulaParam } from "../../api/formulas";
import { clearDraft, readDraft } from "../../utils/drafts";
import { Button } from "../Button";
import { DraftNotice } from "./DraftNotice";
import { type FormDraft, openFormDraft, rebaseFormDraft, useFormDraftSync } from "./formDraft";
import { FieldControl } from "./FormulaParamForm";
import styles from "./LongTextField.module.css";

/** What a record asks of a field it may have to close over. */
export interface LongTextFieldHandle {
  isEditing: () => boolean;
  /** Whether an edit is open with text that differs from the stored one. */
  hasChanges: () => boolean;
  /** Ends the edit, saving what changed. `then` runs once it has ended, and not at all if the save is held or
   *  refused. */
  leave: (then?: () => void) => void;
}

interface LongTextFieldProps {
  ref?: Ref<LongTextFieldHandle>;
  bdbId: string;
  /** The edit action's param the text is written through. */
  param: FormulaParam;
  /** The field's name as the record shows it. */
  label: string;
  /** The text an edit starts from. */
  stored: string;
  /** Where the draft is kept in the browser. */
  draftKey: string;
  /** Draws the text while it is not being edited. */
  renderResting: (text: string) => ReactNode;
  /** The stored text as it is now, loaded again; null when it cannot be told. */
  loadCurrent: () => Promise<string | null>;
  /** Saves the text; rejects with the reason when it is refused. */
  save: (text: string) => Promise<void>;
  /** When the record's values were last loaded: it changes with each load, and only then. */
  loadedAt: number;
}

export function LongTextField({
  ref,
  bdbId,
  param,
  label,
  stored,
  draftKey,
  renderResting,
  loadCurrent,
  save,
  loadedAt,
}: LongTextFieldProps) {
  const [draft, setDraft] = useState<FormDraft | null>(null);
  const [text, setText] = useState(stored);
  const editing = draft !== null;
  // A draft left by an edit that never got saved, offered while the field is at rest.
  const [leftover, setLeftover] = useState(() => readDraft(draftKey) !== null);
  // The stored text found changed when saving, while the save waits for a choice.
  const [conflict, setConflict] = useState<string | null>(null);
  // Text given up for the current version, kept so it can still be copied.
  const [setAside, setSetAside] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The text just saved, shown until the record has loaded it.
  const [saved, setSaved] = useState<{ text: string; at: number } | null>(null);
  if (saved && saved.at !== loadedAt) setSaved(null);

  const leaving = useRef(false);
  const afterLeave = useRef<(() => void) | null>(null);
  // The text as last entered, for a save that outlives the render it started in.
  const latestText = useRef(text);

  useFormDraftSync(draft, { [param.name]: { raw: text } });

  function changeText(next: string) {
    latestText.current = next;
    setText(next);
  }

  function start() {
    const opened = openFormDraft(draftKey, { [param.name]: { raw: stored } });
    changeText(opened.initial[param.name]?.raw ?? stored);
    setDraft(opened.draft);
    setConflict(null);
    setSetAside(null);
    setCopied(false);
    setError(null);
  }

  function end() {
    setDraft(null);
    setConflict(null);
    setError(null);
    setLeftover(false);
    const then = afterLeave.current;
    afterLeave.current = null;
    then?.();
  }

  /** Ends the edit: at once when nothing changed, after the save otherwise. `overwrite` skips the check that the
   *  stored text is still the one the editor opened on, the choice between the two being made. */
  async function leave(then?: () => void, overwrite = false) {
    if (then) afterLeave.current = then;
    if (!draft || leaving.current) return;
    const baseline = draft.seeded[param.name]?.raw ?? "";
    if (latestText.current === baseline) {
      clearDraft(draftKey);
      end();
      return;
    }
    leaving.current = true;
    setSaving(true);
    setError(null);
    try {
      if (!overwrite) {
        const current = await loadCurrent();
        if (current !== null && current !== baseline && current !== latestText.current) {
          afterLeave.current = null;
          setConflict(current);
          return;
        }
      }
      const written = latestText.current;
      await save(written);
      clearDraft(draftKey);
      setSaved({ text: written, at: loadedAt });
      end();
    } catch (err) {
      afterLeave.current = null;
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      leaving.current = false;
      setSaving(false);
    }
  }

  /** Returns the editor to `current` and counts it as unchanged from there, my text staying one tap away. */
  function takeCurrent(current: string, keepMine: boolean) {
    if (!draft) return;
    setSetAside(keepMine ? text : null);
    setCopied(false);
    changeText(current);
    setDraft(rebaseFormDraft(draft, { [param.name]: { raw: current } }));
    setConflict(null);
  }

  useImperativeHandle(ref, () => ({
    isEditing: () => editing,
    hasChanges: () => editing && latestText.current !== stored,
    leave: (then) => void leave(then),
  }));

  if (!editing) {
    const shown = saved?.text ?? stored;
    return (
      <>
        {leftover && (
          <DraftNotice
            actions={
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    clearDraft(draftKey);
                    setLeftover(false);
                  }}
                >
                  Discard draft
                </Button>
                <Button size="sm" variant="secondary" onClick={start}>
                  Resume
                </Button>
              </>
            }
          >
            You have an unsaved draft of this text.
          </DraftNotice>
        )}
        <div
          className={styles.resting}
          role="button"
          tabIndex={0}
          aria-label={`Edit ${label}`}
          onClick={(e) => {
            // A link in the text goes where it points.
            if ((e.target as HTMLElement).closest("a")) return;
            start();
          }}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              start();
            }
          }}
        >
          {shown === "" ? <span className={styles.blank}>—</span> : renderResting(shown)}
        </div>
      </>
    );
  }

  return (
    <div
      className={styles.editing}
      onBlur={(e) => {
        // Judged a moment later, by where the focus then is: an editor rebuilt in place drops the focus and takes
        // it straight back, which is not leaving.
        const field = e.currentTarget;
        window.setTimeout(() => {
          if (field.isConnected && !field.contains(document.activeElement)) void leave();
        }, 0);
      }}
    >
      {/* A press on these buttons leaves the focus in the text: only leaving the field for good ends the edit. */}
      <div onMouseDown={(e) => e.preventDefault()}>
        {draft.restored && !draft.stale && (
          <DraftNotice
            actions={
              <Button size="sm" variant="ghost" onClick={() => takeCurrent(stored, false)}>
                Discard draft
              </Button>
            }
          >
            Restored your unsaved draft.
          </DraftNotice>
        )}
        {draft.restored && draft.stale && (
          <DraftNotice
            actions={
              <>
                <Button size="sm" variant="ghost" onClick={() => takeCurrent(stored, true)}>
                  Use the current version
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDraft({ ...draft, restored: false, stale: false })}
                >
                  Keep my draft
                </Button>
              </>
            }
          >
            This is your unsaved draft. The text has changed since you wrote it.
          </DraftNotice>
        )}
        {setAside !== null && setAside !== "" && (
          <DraftNotice
            actions={
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  navigator.clipboard
                    .writeText(setAside)
                    .then(() => setCopied(true))
                    .catch(() => setError("Couldn't copy"))
                }
              >
                {copied ? "Copied" : "Copy my text"}
              </Button>
            }
          >
            Your text was set aside.
          </DraftNotice>
        )}
      </div>
      <FieldControl bdbId={bdbId} param={param} label={label} value={text} autoFocus onChange={changeText} />
      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}
      <div className={styles.footer} onMouseDown={(e) => e.preventDefault()}>
        {conflict !== null ? (
          <>
            <span className={styles.note}>This text changed while you were editing.</span>
            <Button size="sm" variant="secondary" onClick={() => takeCurrent(conflict, true)}>
              Use the current version
            </Button>
            <Button size="sm" loading={saving} onClick={() => void leave(undefined, true)}>
              Save mine
            </Button>
          </>
        ) : (
          <>
            <span className={styles.note}>Saved when you leave the text.</span>
            <Button size="sm" variant="secondary" loading={saving} onClick={() => void leave()}>
              Done
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
