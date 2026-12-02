import { describe, expect, it } from "vitest";
import type { ChangeBatch, ChangeEntry } from "../api/changes";
import { changedColumns, changeValueText, joinBatches, summarizeBatch } from "./changeSummary";

let nextId = 1;

/** A row change of the given operation on a table, with the row before and after it. */
function row(
  operation: "INSERT" | "UPDATE" | "DELETE",
  table: string,
  before?: Record<string, unknown>,
  after?: Record<string, unknown>,
): ChangeEntry {
  return {
    id: nextId++,
    batch_id: "bake",
    kind: "DML",
    operation,
    origin: "change",
    changed_by: "baker",
    changed_at: "2026-11-29T10:00:00Z",
    table_name: table,
    row_id: "1",
    old_values: before,
    new_values: after,
  };
}

/** A schema change, with the fields of the statement it records. */
function schema(fields: Partial<ChangeEntry>): ChangeEntry {
  return { ...row("INSERT", ""), kind: "DDL", table_name: undefined, row_id: undefined, ...fields };
}

/** A batch of the given entries, listed newest first as the change log returns them. */
function batch(...oldestFirst: ChangeEntry[]): ChangeBatch {
  return {
    batch_id: "bake",
    kind: oldestFirst[0]?.kind ?? "DML",
    origin: "change",
    changed_by: "baker",
    changed_at: "2026-11-29T10:00:00Z",
    entries: [...oldestFirst].reverse(),
  };
}

describe("changedColumns", () => {
  it("names the columns whose value differs", () => {
    const entry = row("UPDATE", "loaves", { name: "rye", grams: 800 }, { name: "dark rye", grams: 800 });
    expect(changedColumns(entry)).toEqual(["name"]);
  });

  it("takes a list and the text holding that list for one value", () => {
    const entry = row("UPDATE", "loaves", { tags: '["dark"]', name: "rye" }, { tags: ["dark"], name: "dark rye" });
    expect(changedColumns(entry)).toEqual(["name"]);
    const changed = row("UPDATE", "loaves", { tags: '["dark"]' }, { tags: ["dark", "seeded"] });
    expect(changedColumns(changed)).toEqual(["tags"]);
  });

  it("counts a column that has a diff, even when its two cut values have the same length", () => {
    const cut = { truncated: true, length: 120 };
    const entry: ChangeEntry = {
      ...row("UPDATE", "notes", { body: cut }, { body: cut }),
      text_diffs: {
        body: {
          old_lines: 9,
          new_lines: 9,
          hunks: [
            {
              old_start: 4,
              new_start: 4,
              lines: [
                { kind: "removed", text: "- [ ] score" },
                { kind: "added", text: "- [x] score" },
              ],
            },
          ],
        },
      },
    };
    expect(changedColumns(entry)).toEqual(["body"]);
  });

  it("compares lists and objects by their content", () => {
    const entry = row("UPDATE", "loaves", { tags: ["dark"], name: "rye" }, { tags: ["dark"], name: "rye" });
    expect(changedColumns(entry)).toEqual([]);
  });
});

describe("summarizeBatch", () => {
  it("counts the rows added to a table", () => {
    const added = batch(row("INSERT", "loaves", undefined, { name: "rye" }));
    expect(summarizeBatch(added)).toBe("Added 1 row to loaves");
  });

  it("names the columns a small update changed", () => {
    const updated = batch(row("UPDATE", "loaves", { name: "rye", grams: 800 }, { name: "dark rye", grams: 850 }));
    expect(summarizeBatch(updated)).toBe("Updated 1 row in loaves: name, grams");
  });

  it("leaves the columns out when an update changed many", () => {
    const before = { a: 1, b: 1, c: 1, d: 1 };
    const updated = batch(row("UPDATE", "loaves", before, { a: 2, b: 2, c: 2, d: 2 }));
    expect(summarizeBatch(updated)).toBe("Updated 1 row in loaves");
  });

  it("groups the rows by table and by what was done, in the order it happened", () => {
    const save = batch(
      row("UPDATE", "expenses", { total: 10 }, { total: 12 }),
      row("DELETE", "expense_shares", { amount: 5 }),
      row("DELETE", "expense_shares", { amount: 5 }),
      row("INSERT", "expense_shares", undefined, { amount: 6 }),
      row("INSERT", "expense_shares", undefined, { amount: 6 }),
    );
    expect(summarizeBatch(save)).toBe(
      "Updated 1 row in expenses: total, deleted 2 rows from expense_shares, added 2 rows to expense_shares",
    );
  });

  it("says there is more past three parts", () => {
    const save = batch(
      row("INSERT", "loaves", undefined, {}),
      row("INSERT", "flours", undefined, {}),
      row("INSERT", "ovens", undefined, {}),
      row("INSERT", "bakers", undefined, {}),
    );
    expect(summarizeBatch(save)).toBe("Added 1 row to loaves, added 1 row to flours, added 1 row to ovens, and 1 more");
  });

  it("describes schema changes", () => {
    const table = { object_type: "TABLE", object_name: "loaves" };
    expect(summarizeBatch(batch(schema({ ...table, operation: "CREATE" })))).toBe("Created table loaves");
    expect(summarizeBatch(batch(schema({ ...table, operation: "DROP" })))).toBe("Dropped table loaves");
    const added = schema({
      ...table,
      operation: "ALTER",
      ddl_subtype: "AddColumn",
      ddl_metadata: { ColumnName: "grams" },
    });
    expect(summarizeBatch(batch(added))).toBe("Added column grams to loaves");
    const renamed = schema({
      ...table,
      operation: "ALTER",
      ddl_subtype: "RenameColumn",
      ddl_metadata: { ColumnName: "grams", NewColumnName: "weight" },
    });
    expect(summarizeBatch(batch(renamed))).toBe("Renamed column grams to weight in loaves");
  });

  it("puts a schema change before the rows it wrote", () => {
    const dropped = batch(
      row("DELETE", "slices", { loaf: 1 }),
      schema({ object_type: "TABLE", object_name: "loaves", operation: "DROP" }),
    );
    expect(summarizeBatch(dropped)).toBe("Dropped table loaves, deleted 1 row from slices");
  });
});

describe("changeValueText", () => {
  it("writes text as it is and a list as JSON", () => {
    expect(changeValueText("rye")).toBe("rye");
    expect(changeValueText(850)).toBe("850");
    expect(changeValueText(["dark", "seeded"])).toBe('["dark","seeded"]');
  });

  it("gives nothing for a missing value", () => {
    expect(changeValueText(null)).toBe("");
    expect(changeValueText(undefined)).toBe("");
  });
});

describe("joinBatches", () => {
  it("joins the pieces of a batch split over two pages, and keeps the others apart", () => {
    const first = { ...batch(row("UPDATE", "loaves", {}, {})), batch_id: "glaze" };
    const pieceOne = { ...batch(row("INSERT", "loaves"), row("INSERT", "loaves")), batch_id: "knead" };
    const pieceTwo = { ...batch(row("INSERT", "loaves")), batch_id: "knead" };
    const joined = joinBatches([[first, pieceOne], [pieceTwo]]);
    expect(joined.map((b) => [b.batch_id, b.entries.length])).toEqual([
      ["glaze", 1],
      ["knead", 3],
    ]);
  });
});
