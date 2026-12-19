/**
 * Marks the page with data-touch while a finger drives it, so the ring around the focused element shows to a keyboard
 * only: a browser also shows it when a dialog opens or closes and moves the focus by itself, which after a tap leaves a
 * ring around something nobody picked. A mouse, or a key that moves the focus, takes the mark away.
 */
export function trackTouchInput() {
  const page = document.documentElement;
  document.addEventListener("pointerdown", (e) => page.toggleAttribute("data-touch", e.pointerType === "touch"), {
    capture: true,
    passive: true,
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Tab" || e.key.startsWith("Arrow")) page.removeAttribute("data-touch");
    },
    { capture: true },
  );
}
