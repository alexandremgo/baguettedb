/**
 * Live-preview layer for the markdown editor: the document stays raw markdown, and decorations render it in place —
 * markup characters hide until the selection reaches them, headings / emphasis / code / links take their rendered
 * look, bullets and task markers become widgets. The unfocused editor shows every construct rendered.
 */

import { indentLess, indentMore } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, type TransactionSpec } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type KeyBinding,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { insertLink, isOpenableLink, listNesting, toggleWrap } from "./markdownCommands";

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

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

/** The address of the link holding a position, if any: a markdown link's, or a bare one's. */
function linkAt(state: EditorState, pos: number): string | null {
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side); node; node = node.parent) {
      if (node.name === "URL") return state.sliceDoc(node.from, node.to);
      if (node.name === "Link") {
        const url = node.getChild("URL");
        return url ? state.sliceDoc(url.from, url.to) : null;
      }
    }
  }
  return null;
}

/** Opens a link in a new tab on a click with the platform's modifier held. A plain click places the caret, which
 *  is how a link's text is edited. */
export const openLinkOnModClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || !(event.metaKey || event.ctrlKey)) return false;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    const href = pos === null ? null : linkAt(view.state, pos);
    if (!href || !isOpenableLink(href)) return false;
    window.open(href, "_blank", "noopener,noreferrer");
    event.preventDefault();
    return true;
  },
});

const dispatch = (view: EditorView, spec: TransactionSpec): boolean => {
  view.dispatch(view.state.update(spec, { scrollIntoView: true, userEvent: "input" }));
  return true;
};

/** Tab in a list item puts it under the item before it. With no such item the key is taken and nothing moves:
 *  indented on its own, the item would turn into a code block. */
function indentListItem(view: EditorView): boolean {
  const nesting = listNesting(view.state);
  if (!nesting.inList) return false;
  if (nesting.canIndent) indentMore(view);
  return true;
}

/** Formatting shortcuts, and Tab bound to list items only: there it indents and outdents, anywhere else it is
 *  left to the browser, which moves the focus on, so the editor never traps a keyboard user. */
export const markdownShortcuts: KeyBinding[] = [
  { key: "Mod-b", run: (view) => dispatch(view, toggleWrap(view.state, "**")) },
  { key: "Mod-i", run: (view) => dispatch(view, toggleWrap(view.state, "*")) },
  { key: "Mod-k", run: (view) => dispatch(view, insertLink(view.state)) },
  { key: "Tab", run: indentListItem },
  { key: "Shift-Tab", run: (view) => listNesting(view.state).inList && indentLess(view) },
];
