/**
 * Live-preview layer for the markdown editor: the document stays raw markdown, and decorations render it in place —
 * markup characters hide until the selection reaches them, headings / emphasis / code / links take their rendered
 * look, bullets and task markers become widgets. The unfocused editor shows every construct rendered.
 */

import { syntaxTree } from "@codemirror/language";
import { EditorSelection, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  type KeyBinding,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";

const hidden = Decoration.replace({});

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const bullet = document.createElement("span");
    bullet.className = "cm-md-bullet";
    bullet.textContent = "•";
    return bullet;
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });

/** Renders a task marker (`[ ]` / `[x]`) as a checkbox whose click rewrites the marker in the source. */
class TaskWidget extends WidgetType {
  readonly checked: boolean;

  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }

  eq(other: TaskWidget): boolean {
    return other.checked === this.checked;
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-md-task";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Mark as not done" : "Mark as done");
    // Keeps the editor's selection where it is: the toggle is a pointer action, not a caret move.
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      const from = view.posAtDOM(box);
      view.dispatch({ changes: { from, to: from + 3, insert: this.checked ? "[ ]" : "[x]" } });
    });
    return box;
  }
}

const markClasses: Record<string, string> = {
  StrongEmphasis: "cm-md-strong",
  Emphasis: "cm-md-em",
  Strikethrough: "cm-md-strike",
  InlineCode: "cm-md-code",
  Link: "cm-md-link",
};

const blockLineClasses: Record<string, string> = {
  Blockquote: "cm-md-quote",
  FencedCode: "cm-md-codeblock",
  CodeBlock: "cm-md-codeblock",
  Table: "cm-md-table",
};

function buildDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const ranges: Range<Decoration>[] = [];
  const selections = state.selection.ranges;
  const touches = (from: number, to: number) =>
    view.hasFocus && selections.some((r) => r.from <= to && r.to >= from);
  const lineActive = (pos: number) => {
    const line = state.doc.lineAt(pos);
    return touches(line.from, line.to);
  };
  const classLines = (from: number, to: number, className: string) => {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      ranges.push(Decoration.line({ class: className }).range(line.from));
      pos = line.to + 1;
    }
  };
  // Extends a hidden block mark over the single space separating it from the content.
  const withTrailingSpace = (to: number) => (state.sliceDoc(to, to + 1) === " " ? to + 1 : to);

  for (const visible of view.visibleRanges) {
    syntaxTree(state).iterate({
      from: visible.from,
      to: visible.to,
      enter: (node) => {
        const { name, from, to } = node;
        const parent = node.node.parent;

        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) {
          classLines(from, from, `cm-md-h cm-md-h${heading[1]}`);
          return;
        }
        if (markClasses[name]) {
          ranges.push(Decoration.mark({ class: markClasses[name] }).range(from, to));
          return;
        }
        if (blockLineClasses[name]) {
          classLines(from, to, blockLineClasses[name]);
          return;
        }

        switch (name) {
          case "HeaderMark":
            if (parent?.name.startsWith("ATXHeading") && !lineActive(from)) {
              ranges.push(hidden.range(from, withTrailingSpace(to)));
            }
            break;
          case "QuoteMark":
            if (!lineActive(from)) {
              ranges.push(hidden.range(from, withTrailingSpace(to)));
            }
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
            if (parent && !touches(parent.from, parent.to)) {
              ranges.push(hidden.range(from, to));
            }
            break;
          case "CodeMark":
            // A fenced block's fences are CodeMarks too; only inline code hides its backticks.
            if (parent?.name === "InlineCode" && !touches(parent.from, parent.to)) {
              ranges.push(hidden.range(from, to));
            }
            break;
          case "LinkMark":
          case "URL":
          case "LinkTitle":
            if (parent?.name === "Link" && !touches(parent.from, parent.to)) {
              ranges.push(hidden.range(from, to));
            }
            break;
          case "ListMark": {
            if (lineActive(from)) break;
            const task = parent?.getChild("Task");
            if (task && state.doc.lineAt(task.from).from === state.doc.lineAt(from).from) {
              // A task item shows its checkbox in place of the bullet.
              ranges.push(hidden.range(from, task.from));
            } else if (parent?.parent?.name === "BulletList") {
              ranges.push(bullet.range(from, to));
            }
            break;
          }
          case "TaskMarker":
            if (!touches(from, to)) {
              const checked = state.sliceDoc(from, to).toLowerCase() === "[x]";
              ranges.push(Decoration.replace({ widget: new TaskWidget(checked) }).range(from, to));
            }
            break;
        }
      },
    });
  }
  return Decoration.set(ranges, true);
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        update.focusChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Wraps each selection range in `mark`, or unwraps a range already surrounded by it. */
function toggleWrap(mark: string) {
  return (view: EditorView): boolean => {
    const { state } = view;
    const size = mark.length;
    const transaction = state.changeByRange((range) => {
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
    view.dispatch(state.update(transaction, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };
}

/** Turns the selection into a link's text and leaves the placeholder address selected for typing over. */
function insertLink(view: EditorView): boolean {
  const { state } = view;
  const address = "https://";
  const transaction = state.changeByRange((range) => {
    const addressFrom = range.to + 3;
    return {
      changes: [
        { from: range.from, insert: "[" },
        { from: range.to, insert: `](${address})` },
      ],
      range: EditorSelection.range(addressFrom, addressFrom + address.length),
    };
  });
  view.dispatch(state.update(transaction, { scrollIntoView: true, userEvent: "input" }));
  return true;
}

export const markdownShortcuts: KeyBinding[] = [
  { key: "Mod-b", run: toggleWrap("**") },
  { key: "Mod-i", run: toggleWrap("*") },
  { key: "Mod-k", run: insertLink },
];
