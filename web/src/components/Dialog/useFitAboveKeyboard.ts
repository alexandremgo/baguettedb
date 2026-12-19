import { type RefObject, useEffect } from "react";

/** What tells a keyboard from a browser bar sliding in or out, in pixels: a bar is never this tall. */
const KEYBOARD_MIN_HEIGHT = 120;

/**
 * Keeps a dialog in the part of the screen a phone's keyboard leaves free. The browser draws its keyboard over the page
 * and slides the page up under it: a panel as tall as the screen then has its top out of sight and its end behind the
 * keyboard, where no scrolling reaches it. While the keyboard is up, this sets the free part on the dialog, in
 * --visible-top, --visible-height and --hidden-below; once it is gone, the page behind is put back where it was.
 */
export function useFitAboveKeyboard(panelRef: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const panel = panelRef.current;
    if (!active || !viewport || !panel) return;
    const pageTop = window.scrollY;
    let fitted = false;

    /** Gives the dialog its usual place and size back. */
    function clear() {
      for (const name of ["--visible-top", "--visible-height", "--hidden-below"]) panel?.style.removeProperty(name);
    }

    /** Sizes the panel to what is in sight while the keyboard is up, and gives it its full height back once it is
     *  gone. */
    function fit() {
      if (!viewport || !panel) return;
      // Zooming in leaves less in sight too, with no keyboard: the panel then keeps its size.
      const hidden = document.documentElement.clientHeight - viewport.height;
      if (viewport.scale <= 1.01 && hidden > KEYBOARD_MIN_HEIGHT) {
        fitted = true;
        panel.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
        panel.style.setProperty("--visible-height", `${viewport.height}px`);
        panel.style.setProperty("--hidden-below", `${hidden - viewport.offsetTop}px`);
        // What is in sight now fits: the slid page goes back, as the panel is not drawn past the slid page's end.
        if (viewport.offsetTop > 0 || window.scrollY !== pageTop) window.scrollTo(0, pageTop);
        return;
      }
      if (!fitted) return;
      fitted = false;
      clear();
      window.scrollTo(0, pageTop);
    }

    /** Fits the panel when the visible area changes size, and as the keyboard comes up, scrolls the field being filled
     *  back in view. */
    function handleResize() {
      const before = fitted;
      fit();
      // The field being filled may have been lower than the panel's new end. A text editor sees to its own cursor.
      const field = document.activeElement;
      const isPlainField = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
      if (fitted && !before && isPlainField && panel?.contains(field)) {
        field.scrollIntoView({ block: "nearest" });
      }
    }

    fit();
    viewport.addEventListener("resize", handleResize);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", handleResize);
      viewport.removeEventListener("scroll", fit);
      clear();
      if (fitted) window.scrollTo(0, pageTop);
    };
  }, [panelRef, active]);
}
