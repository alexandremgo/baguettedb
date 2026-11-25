/** Per-browser drafts of unsaved form input, kept in localStorage so a reload or an accidental close loses nothing.
 *  Storage can be unavailable (private window, blocked site data): every access degrades to "no draft". */

const prefix = "bdb-draft:";

export function readDraft<T>(key: string): T | null {
  try {
    const stored = localStorage.getItem(prefix + key);
    return stored === null ? null : (JSON.parse(stored) as T);
  } catch {
    return null;
  }
}

export function writeDraft(key: string, draft: unknown): void {
  try {
    localStorage.setItem(prefix + key, JSON.stringify(draft));
  } catch {
    // The form keeps working without a draft.
  }
}

/** Removes every draft this browser holds, e.g. when its user signs out: unsaved text is theirs alone. */
export function clearAllDrafts(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      if (key?.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(prefix + key);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
