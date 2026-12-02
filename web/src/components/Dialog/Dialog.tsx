/** Modal dialog using the native <dialog> element. Closes on backdrop click or Escape. */

import { type ReactNode, useEffect, useRef } from "react";
import { registerOpenDialog } from "./openDialogs";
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
}

export function Dialog({ open, onClose, title, children, className, canClose, fillHeight }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  function dismiss() {
    if (canClose && !canClose()) return;
    onClose();
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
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
      className={[styles.dialog, fillHeight ? styles.fillHeight : "", className ?? ""].filter(Boolean).join(" ")}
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
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          dismiss();
        }
      }}
    >
      <div className={styles.content}>
        {title && (
          <div className={styles.header}>
            <h2 className={styles.title}>{title}</h2>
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
