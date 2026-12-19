/** The width of side panels, shared by every panel open at once and remembered in this browser. A browser that
 *  refuses storage keeps the width for the session. */

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "sidePanelWidth";
export const DEFAULT_SIDE_WIDTH = 520;
const MIN_WIDTH = 360;
/** What a panel leaves of the page beside it, so the list stays in sight. */
const PAGE_LEFT = 240;

function stored(): number {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_SIDE_WIDTH;
  } catch {
    return DEFAULT_SIDE_WIDTH;
  }
}

let width = stored();
const listeners = new Set<() => void>();

/** The widest a panel opens at: what still leaves the page beside it. */
function widest(): number {
  return Math.max(MIN_WIDTH, window.innerWidth - PAGE_LEFT);
}

/** Keeps a width between the narrowest a panel reads well at and the widest. */
function clamp(next: number): number {
  return Math.round(Math.min(Math.max(next, MIN_WIDTH), widest()));
}

/** Sets the width of every side panel, and remembers it. */
export function setSidePanelWidth(next: number) {
  width = clamp(next);
  try {
    localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    // The width then lasts the session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Switches side panels between their starting width and the widest: from the starting width to the widest, from
 *  any other width back to the starting one. */
export function toggleSidePanelWidth() {
  setSidePanelWidth(width === DEFAULT_SIDE_WIDTH ? widest() : DEFAULT_SIDE_WIDTH);
}

/** useSidePanelWidth returns the width side panels open at. */
export function useSidePanelWidth(): number {
  return useSyncExternalStore(subscribe, () => width);
}
