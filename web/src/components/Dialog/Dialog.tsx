/** Modal dialog using the native <dialog> element. Closes on backdrop click or Escape. */

import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { openDialogCount, registerOpenDialog } from "./openDialogs";
import styles from "./Dialog.module.css";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  className?: string;
  /** Consulted on every dismissal (Escape, backdrop click, the close button): returning false keeps the dialog
   *  open, e.g. while it holds unsaved input. A browser may still force the close on a repeated Escape, so
   *  onClose can fire regardless. */
  canClose?: () => boolean;
  /** For a dialog given a height through className: its body takes the room the header leaves, as a column its
   *  content can share out, and scrolls when that content needs more. */
  fillHeight?: boolean;
  /** Sizes the dialog to the window, less a margin wide enough to click beside it and close it. Opened over other
   *  dialogs, it sits a step further in for each one, so those behind show around its edges. */
  fillWindow?: boolean;
  /** Opens the dialog as a panel along the window's right edge, the full window on a phone. Panels opened over one
   *  another sit in the same place, so the top one reads as the content of the panel. */
  side?: boolean;
  /** Drawn before the title, e.g. a back button. */
  headerStart?: ReactNode;
  /** Drawn before the close button, e.g. previous and next buttons. */
  headerEnd?: ReactNode;
  /** Receives the keys pressed inside this dialog, not inside a dialog opened over it. */
  onKeyDown?: (e: KeyboardEvent<HTMLDialogElement>) => void;
}

/** The deepest step a window-filling dialog takes in; dialogs opened over more share it. */
const MAX_DEPTH = 3;

export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  canClose,
  fillHeight,
  fillWindow,
  side,
  headerStart,
  headerEnd,
  onKeyDown,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  function dismiss() {
    if (canClose && !canClose()) return;
    onClose();
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      // The dialogs already open are the ones this one opens over.
      dialog.dataset.depth = String(Math.min(openDialogCount(), MAX_DEPTH));
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (open && dialogRef.current) return registerOpenDialog(dialogRef.current);
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={[
        styles.dialog,
        fillHeight ? styles.fillHeight : "",
        fillWindow ? styles.fillWindow : "",
        side ? styles.side : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClose={(e) => {
        // React's synthetic onClose propagates up the component tree (the native close event does
        // not bubble), so a nested dialog closing — e.g. an action dialog inside an interactive
        // row detail — must not close this one: only react to this dialog's own close.
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      onCancel={(e) => {
        if (e.target === dialogRef.current && canClose && !canClose()) {
          e.preventDefault();
        }
      }}
      onKeyDown={(e) => {
        // A dialog opened over this one sits inside it in the page, so its keys arrive here too.
        if (onKeyDown && (e.target as Element).closest("dialog") === dialogRef.current) onKeyDown(e);
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          dismiss();
        }
      }}
    >
      <div className={styles.content}>
        {title && (
          <div className={styles.header}>
            {headerStart}
            <h2 className={styles.title}>{title}</h2>
            {headerEnd}
            <button
              className={styles.close}
              onClick={dismiss}
              aria-label="Close dialog"
            >
              &times;
            </button>
          </div>
        )}
        <div className={styles.body}>{children}</div>
      </div>
    </dialog>
  );
}
