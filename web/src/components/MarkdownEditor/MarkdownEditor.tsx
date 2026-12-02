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
  /** Takes the height its container gives it, scrolling its text inside, where it otherwise sizes to its text. */
  fill?: boolean;
}

export function MarkdownEditor({ compact, fill, ...props }: MarkdownEditorProps) {
  const classes = [styles.editor, compact ? styles.compact : "", fill ? styles.fill : ""];
  return (
    <div className={classes.filter(Boolean).join(" ")}>
      <Suspense fallback={<div className={styles.loading} aria-busy="true" />}>
        <MarkdownEditorImpl {...props} />
      </Suspense>
    </div>
  );
}
