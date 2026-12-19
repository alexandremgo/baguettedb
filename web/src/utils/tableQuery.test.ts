import { describe, expect, it } from "vitest";
import { isNumericType, tableCountQuery, tableRowsQuery } from "./tableQuery";

describe("tableRowsQuery", () => {
  it("reads a page of every row when nothing is searched", () => {
    expect(tableRowsQuery("items", ["id", "name"], "  ", { limit: 51, offset: 100 })).toEqual({
      sql: 'SELECT * FROM "items" LIMIT 51 OFFSET 100',
      args: undefined,
    });
  });

  it("looks for the text in every column", () => {
    expect(tableRowsQuery("items", ["id", "name"], " rye ", { limit: 51, offset: 0 })).toEqual({
      sql: `SELECT * FROM "items" WHERE "id" LIKE ? ESCAPE '\\' OR "name" LIKE ? ESCAPE '\\' LIMIT 51 OFFSET 0`,
      args: [
        { type: "text", value: "%rye%" },
        { type: "text", value: "%rye%" },
      ],
    });
  });

  it("takes the characters LIKE gives a meaning to as plain text", () => {
    expect(tableCountQuery("items", ["notes"], "82%_\\").args).toEqual([{ type: "text", value: "%82\\%\\_\\\\%" }]);
  });

  it("quotes the names of tables and columns", () => {
    expect(tableCountQuery('my "best" loaves', ["order"], "rye").sql).toBe(
      `SELECT COUNT(*) FROM "my ""best"" loaves" WHERE "order" LIKE ? ESCAPE '\\'`,
    );
  });
});

describe("isNumericType", () => {
  it("tells numbers from text", () => {
    expect(["INTEGER", "real", "DECIMAL(10,2)"].every(isNumericType)).toBe(true);
    expect(["TEXT", "BLOB", "DATE", ""].some(isNumericType)).toBe(false);
  });
});
