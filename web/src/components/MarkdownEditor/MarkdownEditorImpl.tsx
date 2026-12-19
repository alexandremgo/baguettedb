/** The CodeMirror-backed body of MarkdownEditor, kept in its own module so the editor ships as a lazy chunk. */

import { useEffect, useRef, useState } from "react";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExtension } from "@codemirror/view";
import { styleNonce } from "../../utils/cspNonce";
import { isEcho, noteEmitted } from "./echoes";
import { EditorToolbar, type ToolbarCommand, type ToolbarState } from "./EditorToolbar";
import { livePreview, markdownShortcuts, openLinkOnModClick } from "./livePreview";
import { listNesting, toggleTask, toggleWrap } from "./markdownCommands";
import { tablePreview } from "./tablePreview";
import styles from "./MarkdownEditor.module.css";

export interface MarkdownEditorImplProps {
  id?: string;
  value: string;
  placeholder?: string;
  ariaLabel: string;
  /** Takes the focus as it appears. */
  autoFocus?: boolean;
  onChange: (value: string) => void;
}

// Mod-Enter is left unbound so the surrounding form can use it to submit.
const editingKeymap = defaultKeymap.filter((binding) => binding.key !== "Mod-Enter");

/** What each toolbar button does to the editor. */
const toolbarCommands: Record<ToolbarCommand, (view: EditorView) => void> = {
  undo,
  redo,
  indent: indentMore,
  outdent: indentLess,
  task: (view) => view.dispatch(toggleTask(view.state)),
  bold: (view) => view.dispatch(toggleWrap(view.state, "**")),
};

export default function MarkdownEditorImpl({
  id,
  value,
  placeholder,
  ariaLabel,
  autoFocus,
  onChange,
}: MarkdownEditorImplProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  // The texts handed to onChange that have not come back through `value` yet.
  const pendingEchoesRef = useRef<string[]>([]);
  // Set while a text from outside is being written in: that change is not an edit to hand back up.
  const applyingOutsideRef = useRef(false);
  const initialRef = useRef({ id, value, placeholder, ariaLabel, autoFocus });
  const [toolbar, setToolbar] = useState<ToolbarState>({
    canUndo: false,
    canRedo: false,
    canIndent: false,
    canOutdent: false,
  });

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const initial = initialRef.current;
    const nonce = styleNonce();
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: initial.value,
        extensions: [
          // CodeMirror inserts its styles as a <style> element, which the page's policy admits only with the nonce.
          ...(nonce ? [EditorView.cspNonce.of(nonce)] : []),
          history(),
          keymap.of([...markdownShortcuts, ...editingKeymap, ...historyKeymap]),
          markdown({ base: markdownLanguage }),
          // Four spaces nest a list item under a bullet and under a numbered item alike.
          indentUnit.of("    "),
          EditorView.lineWrapping,
          // The editor holds prose: the browser's writing help is on, where a code editor turns it off.
          EditorView.contentAttributes.of({
            "aria-label": initial.ariaLabel,
            spellcheck: "true",
            autocorrect: "on",
            autocapitalize: "sentences",
            ...(initial.id ? { id: initial.id } : {}),
          }),
          openLinkOnModClick,
          // The text scrolls under the stuck toolbar: the cursor is kept in view below it, not behind it.
          EditorView.coveredMargins.of((view) => {
            const toolbar = view.dom.parentElement?.previousElementSibling;
            if (!toolbar || getComputedStyle(toolbar).position !== "sticky") return null;
            return { top: toolbar.getBoundingClientRect().bottom, elt: toolbar };
          }),
          ...(initial.placeholder ? [placeholderExtension(initial.placeholder)] : []),
          livePreview,
          tablePreview,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !applyingOutsideRef.current) {
              const text = update.state.doc.toString();
              noteEmitted(pendingEchoesRef.current, text);
              onChangeRef.current(text);
            }
            const nesting = listNesting(update.state);
            const next = {
              canUndo: undoDepth(update.state) > 0,
              canRedo: redoDepth(update.state) > 0,
              canIndent: nesting.canIndent,
              canOutdent: nesting.canOutdent,
            };
            setToolbar((shown) =>
              (Object.keys(next) as (keyof ToolbarState)[]).every((key) => shown[key] === next[key]) ? shown : next,
            );
          }),
        ],
      }),
    });
    viewRef.current = view;
    if (initial.autoFocus) view.focus();

    // A phone's keyboard coming up shortens what holds the editor: once it has, the cursor is brought back in view.
    const viewport = window.visualViewport;
    function keepCursorInView() {
      requestAnimationFrame(() => {
        if (viewRef.current !== view || !view.hasFocus) return;
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { yMargin: 24 }) });
      });
    }
    viewport?.addEventListener("resize", keepCursorInView);
    return () => {
      viewport?.removeEventListener("resize", keepCursorInView);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Applies a value set from outside (a restored or discarded draft). The editor's own edits come back through the
  // same prop, possibly one edit late, and are skipped: written back, a late one would undo the edit made since.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || isEcho(pendingEchoesRef.current, value)) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      applyingOutsideRef.current = true;
      try {
        view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
      } finally {
        applyingOutsideRef.current = false;
      }
    }
  }, [value]);

  function runCommand(command: ToolbarCommand) {
    const view = viewRef.current;
    if (!view) return;
    toolbarCommands[command](view);
    view.focus();
  }

  return (
    <>
      <EditorToolbar state={toolbar} onCommand={runCommand} />
      <div ref={hostRef} className={styles.host} />
    </>
  );
}
