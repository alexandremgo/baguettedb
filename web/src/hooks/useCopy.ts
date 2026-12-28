/** Copying a text from a button that shows the answer itself. */

import { useEffect, useState } from "react";
import { copyText } from "../utils/clipboard";

/**
 * Returns copy, which copies a text to the clipboard, and copied, how it went: true or false for the two seconds that
 * follow, null the rest of the time.
 */
export function useCopy(): { copied: boolean | null; copy: (text: string) => void } {
  // Each copy is a new object, so copying again starts the two seconds over.
  const [answer, setAnswer] = useState<{ copied: boolean } | null>(null);

  useEffect(() => {
    if (answer === null) return;
    const timer = setTimeout(() => setAnswer(null), 2000);
    return () => clearTimeout(timer);
  }, [answer]);

  return {
    copied: answer?.copied ?? null,
    copy: (text) => void copyText(text).then((copied) => setAnswer({ copied })),
  };
}

/** Returns what a copy button says: idle until it is clicked, then how the copy went. */
export function copyLabel(copied: boolean | null, idle = "Copy"): string {
  if (copied === null) return idle;
  return copied ? "Copied" : "Couldn't copy";
}
