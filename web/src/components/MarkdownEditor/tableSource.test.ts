import { describe, expect, it } from "vitest";
import { alignmentOf, inlineParts, splitRow } from "./tableSource";

describe("splitRow", () => {
  it("reads the cells between the pipes, with where each one's text starts", () => {
    expect(splitRow("| flour | 500 g |", 0)).toEqual([
      { text: "flour", offset: 2 },
      { text: "500 g", offset: 10 },
    ]);
  });

  it("counts offsets from the start of the table, not of the row", () => {
    expect(splitRow("| rye |", 20)).toEqual([{ text: "rye", offset: 22 }]);
  });

  it("reads a row written without its outer pipes", () => {
    expect(splitRow("flour | 500 g", 0).map((c) => c.text)).toEqual(["flour", "500 g"]);
  });

  it("keeps an empty cell between two pipes", () => {
    expect(splitRow("| flour |  | 2 |", 0).map((c) => c.text)).toEqual(["flour", "", "2"]);
  });

  it("leaves an escaped pipe inside its cell", () => {
    expect(splitRow("| a \\| b | c |", 0).map((c) => c.text)).toEqual(["a | b", "c"]);
  });
});

describe("alignmentOf", () => {
  it("reads the colons of a delimiter cell", () => {
    expect([":---", "---:", ":---:", "---"].map(alignmentOf)).toEqual(["left", "right", "center", null]);
  });
});

describe("inlineParts", () => {
  it("separates bold, italics, code and a link's text from plain text", () => {
    expect(inlineParts("fold **twice** then *rest* in the `fridge`, see [the recipe](https://example.com/rye)")).toEqual([
      { kind: "text", text: "fold " },
      { kind: "strong", text: "twice" },
      { kind: "text", text: " then " },
      { kind: "em", text: "rest" },
      { kind: "text", text: " in the " },
      { kind: "code", text: "fridge" },
      { kind: "text", text: ", see " },
      { kind: "link", text: "the recipe" },
    ]);
  });

  it("reads underscores as italics", () => {
    expect(inlineParts("_slowly_")).toEqual([{ kind: "em", text: "slowly" }]);
  });

  it("leaves a lone asterisk as text", () => {
    expect(inlineParts("2 * 3 kg")).toEqual([{ kind: "text", text: "2 * 3 kg" }]);
  });
});
