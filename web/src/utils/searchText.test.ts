import { describe, expect, it } from "vitest";
import { foldForSearch, nameMatches } from "./searchText";

describe("foldForSearch", () => {
  it("lowercases and strips accents", () => {
    expect(foldForSearch("Été en Boulangerie")).toBe("ete en boulangerie");
  });
});

describe("nameMatches", () => {
  it.each([
    ["Été en boulangerie", "ete", true],
    ["Bakery board", "BOARD", true],
    ["Bakery board", "  board ", true],
    ["Bakery board", "notes", false],
    ["Bakery board", "", true],
    ["Bakery board", "   ", true],
  ])("%j with %j matches: %s", (name, query, expected) => {
    expect(nameMatches(name, query)).toBe(expected);
  });
});
