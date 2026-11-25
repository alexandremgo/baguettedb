/**
 * Renders a markdown table as a grid while the selection is elsewhere, and gives its source back when the
 * selection enters it: a click on a cell, or an arrow key from the line above or below, puts the caret in the
 * table's text. The unfocused editor shows every table rendered.
 *
 * A grid replaces several lines at once, which CodeMirror only accepts from a state field, hence this layer living
 * apart from the inline live-preview plugin.
 */

import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Prec, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from "@codemirror/view";
import { alignmentOf, inlineParts, splitRow } from "./tableSource";

const setFocused = StateEffect.define<boolean>();

/** Whether the editor holds the focus, kept in the state so decorations can depend on it. */
const focusedField = StateField.define<boolean>({
  create: () => false,
  update(focused, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setFocused)) focused = effect.value;
    }
    return focused;
  },
});

const partTags = { strong: "strong", em: "em", code: "code", link: "span" } as const;

/** Fills a cell with its text, its inline marks rendered. A link shows as its text, styled and not clickable: a
 *  click on a cell is how the table is entered. */
function fillCell(cell: HTMLElement, text: string) {
  for (const part of inlineParts(text)) {
    if (part.kind === "text") {
      cell.append(part.text);
      continue;
    }
    const element = document.createElement(partTags[part.kind]);
    if (part.kind === "link") element.className = "cm-md-link";
    element.textContent = part.text;
    cell.append(element);
  }
}

class TableWidget extends WidgetType {
  readonly source: string;

  constructor(source: string) {
    super();
    this.source = source;
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source;
  }

  get estimatedHeight(): number {
    return this.source.split("\n").length * 30;
  }

  toDOM(view: EditorView): HTMLElement {
    const lines = this.source.split("\n");
    const offsets: number[] = [];
    let offset = 0;
    for (const line of lines) {
      offsets.push(offset);
      offset += line.length + 1;
    }
    const alignments = splitRow(lines[1] ?? "", 0).map((cell) => alignmentOf(cell.text));

    const wrap = document.createElement("div");
    wrap.className = "cm-md-table-widget";
    const table = document.createElement("table");
    const addRow = (parent: HTMLElement, lineIndex: number, tag: "th" | "td") => {
      const row = document.createElement("tr");
      splitRow(lines[lineIndex], offsets[lineIndex]).forEach((source, column) => {
        const cell = document.createElement(tag);
        cell.dataset.offset = String(source.offset);
        if (alignments[column]) cell.style.textAlign = alignments[column];
        fillCell(cell, source.text);
        row.append(cell);
      });
      parent.append(row);
    };
    const head = document.createElement("thead");
    addRow(head, 0, "th");
    const body = document.createElement("tbody");
    for (let i = 2; i < lines.length; i++) {
      if (lines[i].trim() !== "") addRow(body, i, "td");
    }
    table.append(head, body);
    wrap.append(table);

    // A click lands the caret in the clicked cell's text, which turns the grid back into its source.
    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-offset]");
      const from = view.posAtDOM(wrap);
      view.dispatch({ selection: { anchor: from + Number(cell?.dataset.offset ?? 0) }, scrollIntoView: true });
      view.focus();
    });
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildTables(state: EditorState): DecorationSet {
  const focused = state.field(focusedField, false) ?? false;
  const ranges: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== "Table") return;
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      const touched = focused && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
      if (!touched) {
        const widget = new TableWidget(state.sliceDoc(from, to));
        ranges.push(Decoration.replace({ widget, block: true }).range(from, to));
      }
      return false;
    },
  });
  return Decoration.set(ranges);
}

const tableField = StateField.define<DecorationSet>({
  create: buildTables,
  update(tables, tr) {
    const focusChanged = tr.effects.some((effect) => effect.is(setFocused));
    if (tr.docChanged || tr.selection || focusChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      return buildTables(tr.state);
    }
    return tables;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The range of the table holding the given position, if any. */
function tableAt(state: EditorState, pos: number): { from: number; to: number } | null {
  for (let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, 1); node; ) {
    if (node.name === "Table") return { from: node.from, to: node.to };
    node = node.parent;
  }
  return null;
}

/** Moves the caret into a rendered table from the line next to it; the cursor otherwise steps over the grid. */
function enterTable(forward: boolean) {
  return (view: EditorView): boolean => {
    const { state } = view;
    const selection = state.selection.main;
    if (!selection.empty) return false;
    const line = state.doc.lineAt(selection.head);
    // Inside a wrapped line the key first moves within it.
    if (state.doc.lineAt(view.moveVertically(selection, forward).head).number === line.number) return false;
    const targetNumber = line.number + (forward ? 1 : -1);
    if (targetNumber < 1 || targetNumber > state.doc.lines) return false;
    const target = state.doc.line(targetNumber);
    const table = tableAt(state, target.from);
    if (!table || (selection.head >= table.from && selection.head <= table.to)) return false;
    view.dispatch({ selection: { anchor: forward ? target.from : target.to }, scrollIntoView: true });
    return true;
  };
}

export const tablePreview: Extension = [
  focusedField,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
  tableField,
  Prec.high(
    keymap.of([
      { key: "ArrowDown", run: enterTable(true) },
      { key: "ArrowUp", run: enterTable(false) },
    ]),
  ),
];
