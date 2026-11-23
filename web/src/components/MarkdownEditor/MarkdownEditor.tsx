/**
 * Markdown text editor with live preview: the value stays raw markdown source, rendered in place while typing.
 * The editor engine loads on first render as its own chunk; an empty box of the same size holds the layout
 * until it arrives.
 */

import { lazy, Suspense } from "react";
import type { MarkdownEditorProps } from "./MarkdownEditorImpl";
import styles from "./MarkdownEditor.module.css";

const MarkdownEditorImpl = lazy(() => import("./MarkdownEditorImpl"));

export function MarkdownEditor(props: MarkdownEditorProps) {
  return (
    <div className={styles.editor}>
      <Suspense fallback={<div className={styles.loading} aria-busy="true" />}>
        <MarkdownEditorImpl {...props} />
      </Suspense>
    </div>
  );
}
