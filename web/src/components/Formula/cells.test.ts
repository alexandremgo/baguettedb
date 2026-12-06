import { describe, expect, it } from "vitest";
import type { Formula, FormulaParam } from "../../api/formulas";
import type { FormulaDisplay } from "../../api/formulas";
import { cellEdits, cellKey, cellRun, editsInCell, hasPicker, isPick, neighbour, recordEditParams } from "./cells";

/** A prompt param of the given name and type, with any other key set through `extra`. */
function param(name: string, type: FormulaParam["type"], extra: Partial<FormulaParam> = {}): FormulaParam {
  return { name, type, source: "prompt", ...extra };
}

const description = param("description", "text");
const bakedOn = param("baked_on", "date", { optional: true });
const category = param("category", "text", {
  source: "lookup",
  optional: true,
  lookup: { table: "categories", label_column: "name", value_column: "name" },
});
const notes = param("notes", "text", { format: "markdown", optional: true });
const shares = param("shares", "group", {
  optional: true,
  fields: [param("member", "integer"), param("amount", "float")],
});

describe("editsInCell", () => {
  it("accepts a param holding one value", () => {
    expect(editsInCell(description)).toBe(true);
    expect(editsInCell(bakedOn)).toBe(true);
    expect(editsInCell(category)).toBe(true);
    expect(editsInCell(param("sliced", "boolean"))).toBe(true);
  });

  it("leaves a group, a multi-select and long text to the dialog", () => {
    expect(editsInCell(shares)).toBe(false);
    expect(editsInCell(param("tags", "text", { multiple: true }))).toBe(false);
    expect(editsInCell(notes)).toBe(false);
    expect(editsInCell(param("method", "text", { multiline: true }))).toBe(false);
  });
});

describe("isPick and hasPicker", () => {
  it("counts a lookup, a list of options and a checkbox as picks", () => {
    expect(isPick(category)).toBe(true);
    const flour = param("flour", "text", {
      options: [
        { value: "rye", label: "Rye" },
        { value: "spelt", label: "Spelt" },
      ],
    });
    expect(isPick(flour)).toBe(true);
    expect(isPick(param("sliced", "boolean"))).toBe(true);
    expect(isPick(description)).toBe(false);
  });

  it("finds a picker on dates and times that are typed in, not on ones picked from options", () => {
    expect(hasPicker(bakedOn)).toBe(true);
    expect(hasPicker(param("proofed_at", "datetime"))).toBe(true);
    expect(hasPicker(description)).toBe(false);
    expect(hasPicker(param("baked_on", "date", { options: [{ value: "2026-08-26", label: "Market day" }] }))).toBe(false);
  });
});

describe("cellRun", () => {
  const editParams = [description, bakedOn, category, shares];
  const row = {
    description: "Rye loaf",
    baked_on: "2026-08-26",
    category: "Bread",
    shares: '[{"member":1,"amount":4.5},{"member":2,"amount":4.5}]',
    total: 9,
  };

  it("sends the row's values with the edited one replaced", () => {
    expect(cellRun(editParams, row, description, "Spelt loaf")).toEqual({
      missing: false,
      params: {
        description: "Spelt loaf",
        baked_on: "2026-08-26",
        category: "Bread",
        shares: [
          { member: 1, amount: 4.5 },
          { member: 2, amount: 4.5 },
        ],
      },
    });
  });

  it("omits an optional value that was emptied, so it is cleared", () => {
    const run = cellRun(editParams, row, bakedOn, "");
    expect(run.missing).toBe(false);
    expect(run.params).not.toHaveProperty("baked_on");
    expect(run.params.description).toBe("Rye loaf");
  });

  it("reports a required value that was emptied", () => {
    expect(cellRun(editParams, row, description, "  ").missing).toBe(true);
  });

  it("reports a required param the row has no column for", () => {
    const weight = param("grams", "integer");
    expect(cellRun([...editParams, weight], row, description, "Spelt loaf").missing).toBe(true);
  });

  it("falls back on a param's default where the row has no column for it", () => {
    const flour = param("flour", "text", { optional: true, default: "rye" });
    expect(cellRun([description, flour], { description: "Rye loaf" }, description, "Dark rye").params).toEqual({
      description: "Dark rye",
      flour: "rye",
    });
  });
});

describe("cellKey and neighbour", () => {
  it("tells two cells of a row apart", () => {
    expect(cellKey(4, "baked_on")).not.toBe(cellKey(4, "description"));
  });

  it("steps forward and backward, and stops at the ends", () => {
    const cells = ["date", "description", "category"];
    expect(neighbour(cells, "description", false)).toBe("category");
    expect(neighbour(cells, "description", true)).toBe("date");
    expect(neighbour(cells, "category", false)).toBeNull();
    expect(neighbour(cells, "date", true)).toBeNull();
    expect(neighbour(cells, "total", false)).toBeNull();
  });
});

describe("recordEditParams", () => {
  const params = [description, bakedOn, notes, shares];
  const action = { id: "edit-loaf", params } as unknown as Formula;

  it("keeps the single values and the long texts the opening row has a value for", () => {
    const edit = { viewId: "loaves", action, rowValues: { description: "Rye loaf", notes: "Proof overnight." } };
    expect([...recordEditParams(edit, params).keys()]).toEqual(["description", "notes"]);
  });

  it("leaves out a group, even when the row carries it", () => {
    const edit = { viewId: "loaves", action, rowValues: { description: "Rye loaf", shares: "[]" } };
    expect([...recordEditParams(edit, params).keys()]).toEqual(["description"]);
  });

  it("edits nothing without the opening row, or without an edit action", () => {
    expect(recordEditParams({ viewId: "loaves", action, rowValues: null }, params).size).toBe(0);
    expect(recordEditParams(undefined, params).size).toBe(0);
  });
});

describe("cellEdits", () => {
  const rowId = param("rowid", "integer", { source: "selection-single" });
  /** An action of the given id and params, on top of the selected row. */
  const action = (id: string, ...params: FormulaParam[]) => ({ id, params: [rowId, ...params] }) as unknown as Formula;

  // The actions of the bakery's orders view: the edit slot's, and three row actions.
  const editOrder = action("edit-order", description, bakedOn, notes);
  const editShares = action("edit-shares", shares);
  const setCategory = action("set-category", category);
  const markPaid = action("mark-paid");
  const rowActions = [editShares, setCategory, markPaid];

  const columnNames = ["rowid", "description", "baked_on", "notes", "owed_by", "category", "paid", "total"];
  const display: FormulaDisplay = {
    mode: "table",
    columns: [
      { column: "owed_by", edit: "edit-shares" },
      { column: "category", edit: "set-category" },
      { column: "paid", format: "boolean", edit: "mark-paid" },
      { column: "baked_on", format: "date" },
    ],
  };

  it("edits a column in the cell through the edit slot when a param has its name and fits a cell", () => {
    const edits = cellEdits(columnNames, display, editOrder, rowActions);
    expect(edits.get("description")).toEqual({ kind: "cell", action: editOrder, param: description });
    expect(edits.get("baked_on")).toEqual({ kind: "cell", action: editOrder, param: bakedOn });
  });

  it("leaves a column with no param of its name, or with a long text param, out", () => {
    const edits = cellEdits(columnNames, display, editOrder, rowActions);
    expect(edits.has("total")).toBe(false);
    expect(edits.has("notes")).toBe(false);
    expect(edits.has("rowid")).toBe(false);
  });

  it("edits a column in the cell through its own action when that action asks for one value", () => {
    const edits = cellEdits(columnNames, display, editOrder, rowActions);
    expect(edits.get("category")).toEqual({ kind: "cell", action: setCategory, param: category });
  });

  it("opens the form of a column's own action when it asks for a group, or for nothing", () => {
    const edits = cellEdits(columnNames, display, editOrder, rowActions);
    expect(edits.get("owed_by")).toEqual({ kind: "form", action: editShares });
    expect(edits.get("paid")).toEqual({ kind: "form", action: markPaid });
  });

  it("lets a column name the edit slot's action, and opens its form when it asks for several values", () => {
    const named: FormulaDisplay = { mode: "table", columns: [{ column: "total", edit: "edit-order" }] };
    expect(cellEdits(columnNames, named, editOrder, rowActions).get("total")).toEqual({
      kind: "form",
      action: editOrder,
    });
  });

  it("does not edit a column whose action is not among the view's", () => {
    const edits = cellEdits(columnNames, display, editOrder, [markPaid]);
    expect(edits.has("owed_by")).toBe(false);
    expect(edits.has("category")).toBe(false);
    expect(edits.get("paid")).toEqual({ kind: "form", action: markPaid });
  });

  it("edits nothing without any action", () => {
    expect(cellEdits(columnNames, display, undefined, []).size).toBe(0);
    expect(cellEdits(columnNames, null, undefined, []).size).toBe(0);
  });
});
