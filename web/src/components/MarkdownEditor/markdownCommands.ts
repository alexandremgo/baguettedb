/** The editor's formatting commands, as changes computed from a state alone, so they run without a view. */

import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

/** Wraps each selection range in `mark`, or unwraps a range already surrounded by it. */
export function toggleWrap(state: EditorState, mark: string): TransactionSpec {
  const size = mark.length;
  return state.changeByRange((range) => {
    const wrapped =
      state.sliceDoc(range.from - size, range.from) === mark && state.sliceDoc(range.to, range.to + size) === mark;
    if (wrapped) {
      return {
        changes: [
          { from: range.from - size, to: range.from },
          { from: range.to, to: range.to + size },
        ],
        range: EditorSelection.range(range.from - size, range.to - size),
      };
    }
    return {
      changes: [
        { from: range.from, insert: mark },
        { from: range.to, insert: mark },
      ],
      range: EditorSelection.range(range.from + size, range.to + size),
    };
  });
}

/** The address a new link starts with, left selected for typing over. */
export const linkPlaceholder = "https://";

/** Turns each selection range into a link's text, and selects the placeholder address that follows it. */
export function insertLink(state: EditorState): TransactionSpec {
  return state.changeByRange((range) => {
    const addressFrom = range.to + 3;
    return {
      changes: [
        { from: range.from, insert: "[" },
        { from: range.to, insert: `](${linkPlaceholder})` },
      ],
      range: EditorSelection.range(addressFrom, addressFrom + linkPlaceholder.length),
    };
  });
}

/** Whether an address is one the editor opens: a web page or a mail address, never a script. */
export function isOpenableLink(href: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(href);
}
