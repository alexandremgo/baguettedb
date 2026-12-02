/** The editor's formatting commands, as changes computed from a state alone, so they run without a view. */

import { syntaxTree } from "@codemirror/language";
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

/** A list item's start: its indentation, its marker, the space after it, and the task box when it has one. */
const listItemStart = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s+)?/;

/**
 * Turns each selected line into a to-do item: a list item gains a box, any other line becomes a bullet with one.
 * When every selected line already is a to-do item, the boxes are removed instead and plain list items remain.
 *
 * A caret keeps its place in the text: on an empty line it ends up after the new box, ready to type.
 */
export function toggleTask(state: EditorState): TransactionSpec {
  const lines = new Map<number, { from: number; text: string }>();
  for (const range of state.selection.ranges) {
    for (let line = state.doc.lineAt(range.from); ; line = state.doc.line(line.number + 1)) {
      lines.set(line.number, { from: line.from, text: line.text });
      if (line.to >= range.to) break;
    }
  }
  const items = [...lines.values()].map((line) => ({ line, start: listItemStart.exec(line.text) }));
  const allTasks = items.every(({ start }) => start?.[4] !== undefined);
  const changes: { from: number; to?: number; insert?: string }[] = [];
  for (const { line, start } of items) {
    if (!start) {
      const indent = line.text.length - line.text.trimStart().length;
      changes.push({ from: line.from + indent, insert: "- [ ] " });
      continue;
    }
    const afterMarker = line.from + start[1].length + start[2].length + start[3].length;
    if (start[4] === undefined) {
      changes.push({ from: afterMarker, insert: "[ ] " });
    } else if (allTasks) {
      changes.push({ from: afterMarker, to: afterMarker + start[4].length });
    }
  }
  const changeSet = state.changes(changes);
  return { changes: changeSet, selection: state.selection.map(changeSet, 1) };
}

/** Where the caret's list item stands in its list, for the commands that move it a level in or out. */
export interface ListNesting {
  inList: boolean;
  /** The item has an item before it to go under: indented without one, it would read as a code block. */
  canIndent: boolean;
  /** The item sits under another item. */
  canOutdent: boolean;
}

export function listNesting(state: EditorState): ListNesting {
  for (let node = syntaxTree(state).resolveInner(state.selection.main.head, -1); node.parent; node = node.parent) {
    if (node.name !== "ListItem") continue;
    return {
      inList: true,
      canIndent: node.prevSibling?.name === "ListItem",
      canOutdent: node.parent.parent?.name === "ListItem",
    };
  }
  return { inList: false, canIndent: false, canOutdent: false };
}
