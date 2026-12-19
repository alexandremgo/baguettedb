/** Small menu of actions behind a trigger button. On a computer it drops down from the button; on a phone it slides up
 *  from the bottom of the screen, with rows made for a finger. It closes on a press outside, Escape, or a pick. */

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { showAnchoredPopover } from "../../utils/anchoredPopover";
import { Button } from "../Button";
import { Ellipsis } from "../icons";
import styles from "./Menu.module.css";

export interface MenuItem {
  label: ReactNode;
  onSelect: () => void;
  /** Renders the item in the destructive color (e.g. Delete). */
  destructive?: boolean;
  /** Draws a rule above the item, opening a new group. */
  separatorBefore?: boolean;
}

interface MenuProps {
  /** Trigger label; defaults to an ellipsis glyph. */
  label?: ReactNode;
  items: MenuItem[];
  "aria-label"?: string;
  /** The heading over the menu on a phone, where it no longer sits by its button; its aria-label when absent. */
  title?: string;
  /** Which edge of the trigger the open list lines up with; "right" (the default) suits a trigger at the right end of
   *  a row, "left" one at its start. */
  align?: "left" | "right";
}

export function Menu({
  label = <Ellipsis size={16} aria-hidden="true" />,
  items,
  "aria-label": ariaLabel,
  title = ariaLabel,
  align = "right",
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <div className={styles.root} ref={rootRef}>
      <Button
        size="sm"
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        {label}
      </Button>
      {open && (
        <OpenMenu anchorRef={rootRef} items={items} title={title} align={align} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

interface OpenMenuProps {
  /** Holds the trigger and the open menu. */
  anchorRef: RefObject<HTMLDivElement | null>;
  items: MenuItem[];
  title?: string;
  align: "left" | "right";
  onClose: () => void;
}

function OpenMenu({ anchorRef, items, title, align, onClose }: OpenMenuProps) {
  const phone = useMediaQuery("(max-width: 768px)");
  return phone ? (
    <MenuSheet items={items} title={title} onClose={onClose} />
  ) : (
    <MenuPopover anchorRef={anchorRef} items={items} align={align} onClose={onClose} />
  );
}

/** The open list as a top-layer popover anchored to the trigger, so a clipping ancestor (a table's scroll wrapper, a
 *  modal) can never cut it off. */
function MenuPopover({ anchorRef, items, align, onClose }: Omit<OpenMenuProps, "title">) {
  const listRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    if (anchorRef.current && listRef.current) {
      showAnchoredPopover(anchorRef.current, listRef.current, align);
    }
  }, [anchorRef, align]);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      // The popover list stays a DOM child of the anchor, so this covers clicks inside it too.
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) close.current();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") close.current();
    }
    // The list sits at viewport coordinates; a scroll would leave it floating detached.
    function onScroll() {
      close.current();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [anchorRef]);

  return (
    <div className={styles.list} role="menu" ref={listRef} popover="manual">
      <MenuItems items={items} onClose={onClose} />
    </div>
  );
}

/** The open list as a sheet along the bottom of a phone's screen. A modal dialog: a tap beside it closes it and goes no
 *  further, so it never presses what is behind. */
function MenuSheet({ items, title, onClose }: Pick<OpenMenuProps, "items" | "title" | "onClose">) {
  const sheetRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (sheet && !sheet.open) sheet.showModal();
  }, []);

  return (
    <dialog
      ref={sheetRef}
      className={styles.sheet}
      aria-label={title}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      // The sheet is a child, in the page, of the row or card its button is in: what happens in it is not for them, a
      // press being a tap on the row or the start of a drag there.
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === sheetRef.current) onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div className={styles.sheetBody}>
        {title && <h2 className={styles.sheetTitle}>{title}</h2>}
        <div role="menu" aria-label={title} className={styles.sheetList}>
          <MenuItems items={items} onClose={onClose} />
        </div>
      </div>
    </dialog>
  );
}

function MenuItems({ items, onClose }: Pick<OpenMenuProps, "items" | "onClose">) {
  return items.map((item, i) => (
    <Fragment key={i}>
      {item.separatorBefore && i > 0 && <hr className={styles.separator} role="separator" />}
      <button
        type="button"
        role="menuitem"
        className={[styles.item, item.destructive ? styles.destructive : ""].filter(Boolean).join(" ")}
        onClick={() => {
          onClose();
          item.onSelect();
        }}
      >
        {item.label}
      </button>
    </Fragment>
  ));
}
