/** Modal dialog using the native <dialog> element. Closes on backdrop click or Escape. */

import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useRef,
} from "react";
import { openDialogCount, registerOpenDialog } from "./openDialogs";
import { setSidePanelWidth, toggleSidePanelWidth, useSidePanelWidth } from "./sidePanelWidth";
import { useFitAboveKeyboard } from "./useFitAboveKeyboard";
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
  /** Consulted on a click outside the dialog: returning true keeps it open and shakes it, to say it holds input not
   *  saved yet. Escape and the close button are left to canClose. */
  holdOnOutsideClick?: () => boolean;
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
  holdOnOutsideClick,
  onKeyDown,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sideWidth = useSidePanelWidth();

  /** Shakes the dialog. It runs apart from the dialog's CSS animations, so the opening one does not play again after
   *  it; a reader who asks for reduced motion gets no shake. */
  function shake() {
    const dialog = dialogRef.current;
    if (!dialog || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    dialog.animate(
      [
        { transform: "translateX(0)" },
        { transform: "translateX(-6px)" },
        { transform: "translateX(6px)" },
        { transform: "translateX(-6px)" },
        { transform: "translateX(6px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 320, easing: "ease-in-out" },
    );
  }

  function dismiss() {
    if (canClose && !canClose()) return;
    onClose();
  }

  const resizeHandleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      // The dialogs already open are the ones this one opens over.
      dialog.dataset.depth = String(Math.min(openDialogCount(), MAX_DEPTH));
      dialog.showModal();
      // The browser focuses the first thing that takes the focus, a side panel's resize handle. The panel takes it
      // instead, so the handle lights up only for someone who tabs to it.
      if (document.activeElement === resizeHandleRef.current) dialog.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (open && dialogRef.current) return registerOpenDialog(dialogRef.current);
  }, [open]);

  useFitAboveKeyboard(dialogRef, open);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className={[
        styles.dialog,
        fillHeight ? styles.fillHeight : "",
        fillWindow ? styles.fillWindow : "",
        side ? styles.side : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={side ? ({ "--side-width": `${sideWidth}px` } as CSSProperties) : undefined}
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
      onMouseDown={(e) => {
        // The press beside a held dialog keeps the focus where it is: a field that saves when left stays open.
        if (e.target === dialogRef.current && holdOnOutsideClick?.()) {
          e.preventDefault();
          shake();
        }
      }}
      onClick={(e) => {
        if (e.target !== dialogRef.current) return;
        if (holdOnOutsideClick?.()) return;
        dismiss();
      }}

    >
      {side && <ResizeHandle ref={resizeHandleRef} width={sideWidth} />}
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

/** The left edge of a side panel, dragged to set its width. The arrow keys move it too, and a double click switches
 *  between the starting width and the widest. */
function ResizeHandle({ ref, width }: { ref: Ref<HTMLDivElement>; width: number }) {
  // Where the drag started, and the width then: the pointer's travel to the left widens the panel by as much.
  const drag = useRef<{ x: number; width: number } | null>(null);

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the panel"
      aria-valuenow={width}
      tabIndex={0}
      className={styles.resizeHandle}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        if (drag.current) setSidePanelWidth(drag.current.width + drag.current.x - e.clientX);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onDoubleClick={toggleSidePanelWidth}
      onKeyDown={(e) => {
        const by = e.key === "ArrowLeft" ? 32 : e.key === "ArrowRight" ? -32 : 0;
        if (!by) return;
        e.preventDefault();
        setSidePanelWidth(width + by);
      }}
    />
  );
}
