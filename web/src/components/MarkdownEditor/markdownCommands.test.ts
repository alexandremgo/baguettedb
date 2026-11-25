import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { insertLink, isOpenableLink, linkPlaceholder, toggleWrap } from "./markdownCommands";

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
