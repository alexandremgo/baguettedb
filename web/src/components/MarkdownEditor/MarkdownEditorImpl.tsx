/** The CodeMirror-backed body of MarkdownEditor, kept in its own module so the editor ships as a lazy chunk. */

import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExtension } from "@codemirror/view";
import { livePreview, markdownShortcuts, openLinkOnModClick } from "./livePreview";
import { tablePreview } from "./tablePreview";

export interface MarkdownEditorImplProps {
  id?: string;
  value: string;
  placeholder?: string;
  ariaLabel: string;
  onChange: (value: string) => void;
}

// Mod-Enter is left unbound so the surrounding form can use it to submit.
const editingKeymap = defaultKeymap.filter((binding) => binding.key !== "Mod-Enter");

export default function MarkdownEditorImpl({ id, value, placeholder, ariaLabel, onChange }: MarkdownEditorImplProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const lastEmittedRef = useRef(value);
  const initialRef = useRef({ id, value, placeholder, ariaLabel });

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const initial = initialRef.current;
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: initial.value,
        extensions: [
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
          ...(initial.placeholder ? [placeholderExtension(initial.placeholder)] : []),
          livePreview,
          tablePreview,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const text = update.state.doc.toString();
              lastEmittedRef.current = text;
              onChangeRef.current(text);
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Applies a value set from outside (a restored or discarded draft); the editor's own edits come back through
  // the same prop and are skipped.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || value === lastEmittedRef.current) return;
    const current = view.state.doc.toString();
    lastEmittedRef.current = value;
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div ref={hostRef} />;
}
