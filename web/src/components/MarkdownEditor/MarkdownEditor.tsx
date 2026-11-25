/**
 * Markdown text editor with live preview: the value stays raw markdown source, rendered in place while typing.
 * The editor engine loads as its own chunk. MarkdownEditor loads it on first render, an empty box of the same size
 * holding the layout until it arrives. DeferredMarkdownEditor loads it only once its field is used.
 */

import { lazy, Suspense, useRef, useState } from "react";
import type { MarkdownEditorProps } from "./MarkdownEditorImpl";
import styles from "./MarkdownEditor.module.css";

const loadEditor = () => import("./MarkdownEditorImpl");
const MarkdownEditorImpl = lazy(loadEditor);

export function MarkdownEditor(props: MarkdownEditorProps) {
  return (
    <div className={styles.editor}>
      <Suspense fallback={<div className={styles.loading} aria-busy="true" />}>
        <MarkdownEditorImpl {...props} />
      </Suspense>
    </div>
  );
}

interface DeferredMarkdownEditorProps extends Omit<MarkdownEditorProps, "takeOver" | "onReady"> {
  /** Height of the textarea shown until the editor takes over. */
  rows?: number;
  /** The look of that textarea, the surrounding form's own. */
  textareaClassName?: string;
}

/**
 * A markdown field that costs nothing until it is used: a plain textarea, replaced by the editor the first time it
 * takes the focus. Typing goes on in the textarea while the editor loads; the editor then mounts beside it, takes
 * its text, selection and focus, and the textarea goes. The focus passes from one to the other without a gap, so a
 * phone's keyboard stays up.
 */
export function DeferredMarkdownEditor({ rows, textareaClassName, id, ...props }: DeferredMarkdownEditorProps) {
  const [stage, setStage] = useState<"textarea" | "loading" | "handover" | "editor">("textarea");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function loadOnFirstUse() {
    if (stage !== "textarea") return;
    setStage("loading");
    // A failed load leaves the textarea in place, to try again on its next focus.
    loadEditor().then(
      () => setStage("handover"),
      () => setStage("textarea"),
    );
  }

  return (
    <div className={styles.deferred}>
      {stage !== "editor" && (
        <textarea
          ref={textareaRef}
          id={id}
          className={[textareaClassName ?? "", stage === "handover" ? styles.handingOver : ""].join(" ").trim()}
          rows={rows}
          value={props.value}
          aria-label={props.ariaLabel}
          placeholder={props.placeholder}
          onFocus={loadOnFirstUse}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
      {(stage === "handover" || stage === "editor") && (
        <div className={`${styles.editor} ${styles.compact}`}>
          <Suspense fallback={null}>
            <MarkdownEditorImpl
              {...props}
              takeOver={() => {
                const textarea = textareaRef.current;
                if (!textarea) return null;
                return {
                  focus: document.activeElement === textarea,
                  anchor: textarea.selectionStart,
                  head: textarea.selectionEnd,
                };
              }}
              onReady={() => setStage("editor")}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
