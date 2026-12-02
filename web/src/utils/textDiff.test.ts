import { describe, expect, it } from "vitest";
import type { DiffLine, TextDiff } from "../api/changes";
import { cutValueText, diffParts, foldLines, isCutValue } from "./textDiff";

const same = (text: string): DiffLine => ({ kind: "same", text });

describe("isCutValue", () => {
  it("tells a cut value from the values a row holds", () => {
    expect(isCutValue({ truncated: true, length: 900, excerpt: "feed the starter", excerpt_start: 1 })).toBe(true);
    expect(isCutValue("feed the starter")).toBe(false);
    expect(isCutValue(["dark", "seeded"])).toBe(false);
    expect(isCutValue(null)).toBe(false);
  });
});

describe("cutValueText", () => {
  it("marks each side the text goes on", () => {
    expect(cutValueText({ truncated: true, length: 900, excerpt: "feed", excerpt_start: 1 })).toBe("feed…");
    expect(cutValueText({ truncated: true, length: 900, excerpt: "fold", excerpt_start: 400 })).toBe("…fold…");
    expect(cutValueText({ truncated: true, length: 900, excerpt: "cool", excerpt_start: 897 })).toBe("…cool");
  });

  it("gives nothing for a cut value that has no excerpt", () => {
    expect(cutValueText({ truncated: true, length: 900 })).toBe("");
  });

  it("counts characters, not the units a string holds them in", () => {
    expect(cutValueText({ truncated: true, length: 3, excerpt: "🥖🥖", excerpt_start: 2 })).toBe("…🥖🥖");
  });
});

describe("diffParts", () => {
  it("counts the kept lines left out before, between and after the passages", () => {
    const diff: TextDiff = {
      old_lines: 30,
      new_lines: 30,
      hunks: [
        {
          old_start: 4,
          new_start: 4,
          lines: [same("mix"), { kind: "removed", text: "rest" }, { kind: "added", text: "fold" }, same("shape")],
        },
        { old_start: 20, new_start: 20, lines: [same("score"), { kind: "added", text: "steam" }, same("bake")] },
      ],
    };
    expect(diffParts(diff).map((part) => (part.kind === "fold" ? part.count : part.text))).toEqual([
      3, "mix", "rest", "fold", "shape", 13, "score", "steam", "bake", 8,
    ]);
  });

  it("has no fold where a passage touches an end of the text", () => {
    const diff: TextDiff = {
      old_lines: 2,
      new_lines: 3,
      hunks: [{ old_start: 1, new_start: 1, lines: [{ kind: "added", text: "weigh" }, same("mix"), same("bake")] }],
    };
    expect(diffParts(diff).some((part) => part.kind === "fold")).toBe(false);
  });

  it("counts the lines after a passage that only removes", () => {
    const diff: TextDiff = {
      old_lines: 5,
      new_lines: 4,
      hunks: [{ old_start: 1, new_start: 1, lines: [{ kind: "removed", text: "rest" }, same("mix")] }],
    };
    expect(diffParts(diff)).toEqual([
      { kind: "removed", text: "rest" },
      same("mix"),
      { kind: "fold", count: 3, start: 2 },
    ]);
  });

  it("gives each fold the line where it starts in the new text", () => {
    const diff: TextDiff = {
      old_lines: 9,
      new_lines: 10,
      hunks: [{ old_start: 4, new_start: 4, lines: [same("fold"), { kind: "added", text: "rest" }, same("shape")] }],
    };
    expect(diffParts(diff).filter((part) => part.kind === "fold")).toEqual([
      { kind: "fold", count: 3, start: 1 },
      { kind: "fold", count: 4, start: 7 },
    ]);
  });
});

describe("foldLines", () => {
  const recipe = ["weigh", "mix", "fold", "rest", "shape", "score", "bake"].join("\n");

  it("reads the lines of a fold from the new text", () => {
    expect(foldLines({ kind: "fold", count: 2, start: 1 }, recipe)).toEqual([same("weigh"), same("mix")]);
    expect(foldLines({ kind: "fold", count: 3, start: 5 }, recipe)).toEqual([
      same("shape"),
      same("score"),
      same("bake"),
    ]);
  });

  it("fills every fold of a diff, so the parts hold the whole new text", () => {
    const diff: TextDiff = {
      old_lines: 6,
      new_lines: 7,
      hunks: [{ old_start: 3, new_start: 3, lines: [same("fold"), { kind: "added", text: "rest" }, same("shape")] }],
    };
    const lines = diffParts(diff).flatMap((part) => (part.kind === "fold" ? foldLines(part, recipe) : [part]));
    expect(lines.map((line) => line.text).join("\n")).toBe(recipe);
  });

  it("gives no line for an empty text", () => {
    expect(foldLines({ kind: "fold", count: 1, start: 1 }, "")).toEqual([]);
  });
});
