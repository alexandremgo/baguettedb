/**
 * Markdown text editor with live preview: the value stays raw markdown source, rendered in place while typing.
 * The editor engine loads as its own chunk, on first render; an empty box of the same size holds the layout until
 * it arrives.
 */

import { lazy, Suspense } from "react";
import type { MarkdownEditorImplProps } from "./MarkdownEditorImpl";
import styles from "./MarkdownEditor.module.css";

const MarkdownEditorImpl = lazy(() => import("./MarkdownEditorImpl"));

interface MarkdownEditorProps extends MarkdownEditorImplProps {
  /** A few lines tall rather than a writing surface, for a form that is always on the page. */
  compact?: boolean;
}

export function MarkdownEditor({ compact, ...props }: MarkdownEditorProps) {
  return (
    <div className={[styles.editor, compact ? styles.compact : ""].filter(Boolean).join(" ")}>
      <Suspense fallback={<div className={styles.loading} aria-busy="true" />}>
        <MarkdownEditorImpl {...props} />
      </Suspense>
    </div>
  );
}
