import { describe, expect, it } from "vitest";
import { tableEntries } from "./tableEntries";

/** Builds a row as the server lists it: a name, then a kind. */
function row(name: string, kind: string) {
  return [
    { type: "text" as const, value: name },
    { type: "text" as const, value: kind },
  ];
}

describe("tableEntries", () => {
  it("lists the tables first, then the views, then the virtual tables, each by name", () => {
    const rows = [
      row("all_orders", "view"),
      row("bread_fts", "virtual"),
      row("orders", "table"),
      row("breads", "table"),
    ];
    expect(tableEntries(rows)).toEqual([
      { name: "breads", kind: "table" },
      { name: "orders", kind: "table" },
      { name: "all_orders", kind: "view" },
      { name: "bread_fts", kind: "virtual" },
    ]);
  });

  it("takes an unknown or missing kind for a table", () => {
    expect(tableEntries([row("breads", "shadow"), [{ type: "text", value: "orders" }]])).toEqual([
      { name: "breads", kind: "table" },
      { name: "orders", kind: "table" },
    ]);
  });
});
