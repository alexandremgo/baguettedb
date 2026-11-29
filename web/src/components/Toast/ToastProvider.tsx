/** Toast notification system. Wrap app in ToastProvider, then call useToast().toast(). */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTopDialog } from "../Dialog/openDialogs";
import { Check, CircleAlert, Info, X } from "../icons";
import { ToastContext, type ToastAction } from "./context";
import styles from "./Toast.module.css";

type ToastVariant = "default" | "success" | "error";

interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
}

const TOAST_DURATION = 4000;

const variantIcons = { default: Info, success: Check, error: CircleAlert };

/** One toast. It slides in once: drawn again elsewhere in the page, it is simply there. */
function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const [entered, setEntered] = useState(false);
  const Icon = variantIcons[toast.variant];
  return (
    <div
      className={[styles.toast, styles[toast.variant], entered ? "" : styles.entering].filter(Boolean).join(" ")}
      role={toast.variant === "error" ? "alert" : undefined}
      onAnimationEnd={() => setEntered(true)}
    >
      <Icon size={16} className={styles.icon} aria-hidden="true" />
      <span className={styles.message}>{toast.message}</span>
      {toast.action && (
        <button
          className={styles.action}
          onClick={() => {
            toast.action!.onClick();
            onDismiss();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button className={styles.dismiss} onClick={onDismiss} aria-label="Dismiss">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback(
    (
      message: string,
      variant: ToastVariant = "default",
      durationMs: number = TOAST_DURATION,
      action?: ToastAction,
    ) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev, { id, message, variant, action }]);

      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
    },
    [],
  );

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // The toasts are drawn in a node of their own, moved into whichever modal dialog is on top: the page behind a
  // modal cannot be clicked, and a toast's button has to be. Moving the node keeps the toasts as they are.
  const [host] = useState(() => document.createElement("div"));
  const topDialog = useTopDialog();
  useEffect(() => {
    (topDialog ?? document.body).appendChild(host);
    return () => host.remove();
  }, [host, topDialog]);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      {createPortal(
        <div className={styles.container} aria-live="polite">
          {toasts.map((t) => (
            <ToastItem key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
          ))}
        </div>,
        host,
      )}
    </ToastContext.Provider>
  );
}
