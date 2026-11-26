import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  insertLink,
  isOpenableLink,
  linkPlaceholder,
  listNesting,
  toggleTask,
  toggleWrap,
} from "./markdownCommands";

/** Applies a command to a document with one selection, and returns the text and selection it leaves. */
function run(doc: string, from: number, to: number, command: (state: EditorState) => ReturnType<typeof toggleWrap>) {
  const state = EditorState.create({ doc, selection: EditorSelection.range(from, to) });
  const next = state.update(command(state)).state;
  const selection = next.selection.main;
  return { doc: next.doc.toString(), selected: next.sliceDoc(selection.from, selection.to) };
}

describe("toggleWrap", () => {
  it("wraps the selection and keeps it selected", () => {
    expect(run("knead the dough", 6, 9, (s) => toggleWrap(s, "**"))).toEqual({
      doc: "knead **the** dough",
      selected: "the",
    });
  });

  it("unwraps a selection already wrapped", () => {
    expect(run("knead **the** dough", 8, 11, (s) => toggleWrap(s, "**"))).toEqual({
      doc: "knead the dough",
      selected: "the",
    });
  });

  it("leaves an empty pair around a caret, ready to type in", () => {
    expect(run("rest ", 5, 5, (s) => toggleWrap(s, "*"))).toEqual({ doc: "rest **", selected: "" });
  });
});

describe("insertLink", () => {
  it("makes the selection a link's text and selects the address to type over", () => {
    expect(run("see the recipe", 8, 14, insertLink)).toEqual({
      doc: `see the [recipe](${linkPlaceholder})`,
      selected: linkPlaceholder,
    });
  });
});

describe("isOpenableLink", () => {
  it("accepts web and mail addresses only", () => {
    expect(["https://example.com", "http://example.com", "mailto:baker@example.com"].every(isOpenableLink)).toBe(true);
    expect(["javascript:alert(1)", "data:text/html,x", "/relative", "example.com"].some(isOpenableLink)).toBe(false);
  });
});

/** Applies toggleTask to a document with the given selection, and returns the text and where the caret ends. */
function task(doc: string, from: number, to = from) {
  const state = EditorState.create({ doc, selection: EditorSelection.range(from, to) });
  const next = state.update(toggleTask(state)).state;
  return { doc: next.doc.toString(), head: next.selection.main.head };
}

describe("toggleTask", () => {
  it("gives a bullet a box", () => {
    expect(task("- weigh flour", 5).doc).toBe("- [ ] weigh flour");
  });

  it("makes a plain line a bullet with a box", () => {
    expect(task("weigh flour", 0).doc).toBe("- [ ] weigh flour");
  });

  it("leaves the caret after the box on an empty line", () => {
    expect(task("", 0)).toEqual({ doc: "- [ ] ", head: 6 });
  });

  it("keeps a nested item's indentation and a numbered item's number", () => {
    expect(task("    - shape loaves", 8).doc).toBe("    - [ ] shape loaves");
    expect(task("2. bake", 4).doc).toBe("2. [ ] bake");
  });

  it("removes the box of a to-do item, checked or not", () => {
    expect(task("- [ ] weigh flour", 8).doc).toBe("- weigh flour");
    expect(task("- [x] weigh flour", 8).doc).toBe("- weigh flour");
  });

  it("adds the missing boxes when only some selected lines are to-do items", () => {
    const doc = "- [ ] feed starter\n- autolyse\nshape";
    expect(task(doc, 0, doc.length).doc).toBe("- [ ] feed starter\n- [ ] autolyse\n- [ ] shape");
  });

  it("removes every box when all selected lines are to-do items", () => {
    const doc = "- [ ] feed starter\n- [x] autolyse";
    expect(task(doc, 0, doc.length).doc).toBe("- feed starter\n- autolyse");
  });
});

/** The nesting read at the place marked `|` in a markdown document. */
function nestingAt(marked: string) {
  const state = EditorState.create({
    doc: marked.replace("|", ""),
    selection: { anchor: marked.indexOf("|") },
    extensions: [markdown({ base: markdownLanguage })],
  });
  return listNesting(state);
}

describe("listNesting", () => {
  it("finds no list outside one", () => {
    expect(nestingAt("knead|")).toEqual({ inList: false, canIndent: false, canOutdent: false });
  });

  it("keeps a list's first item where it is", () => {
    expect(nestingAt("- feed starter|\n- autolyse")).toEqual({ inList: true, canIndent: false, canOutdent: false });
  });

  it("lets an item go under the one before it", () => {
    expect(nestingAt("- feed starter\n- autolyse|")).toEqual({ inList: true, canIndent: true, canOutdent: false });
  });

  it("lets a nested item come back out", () => {
    expect(nestingAt("- feed starter\n    - autolyse|")).toEqual({ inList: true, canIndent: false, canOutdent: true });
  });

  it("reads an empty item the caret has just opened", () => {
    expect(nestingAt("- feed starter\n- |")).toEqual({ inList: true, canIndent: true, canOutdent: false });
  });
});
