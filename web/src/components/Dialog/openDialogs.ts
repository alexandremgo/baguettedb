/** The dialogs open as modals, in the order they opened. A modal dialog makes the rest of the page unreachable, so
 *  what has to stay within reach while one is open (a toast and its button) is drawn inside the topmost one. */

import { useSyncExternalStore } from "react";

const open: HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Records a dialog as open, on top of those already open, and returns the call that takes it back off. */
export function registerOpenDialog(dialog: HTMLDialogElement): () => void {
  open.push(dialog);
  notify();
  return () => {
    const index = open.indexOf(dialog);
    if (index !== -1) open.splice(index, 1);
    notify();
  };
}

/** Returns how many dialogs are open as modals. */
export function openDialogCount(): number {
  return open.length;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** useTopDialog returns the modal dialog on top of the others, or null while none is open. */
export function useTopDialog(): HTMLDialogElement | null {
  return useSyncExternalStore(subscribe, () => open[open.length - 1] ?? null);
}
