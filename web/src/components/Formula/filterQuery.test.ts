import { describe, expect, it } from "vitest";
import type { FormulaParam } from "../../api/formulas";
import { fieldsFromQuery, filterQuery } from "./filterQuery";

function param(name: string, extra: Partial<FormulaParam> = {}): FormulaParam {
  return { name, type: "text", source: "prompt", optional: true, ...extra };
}

const status = param("status", {
  default: "todo",
  options: [
    { value: "todo", label: "To do" },
    { value: "done", label: "Done" },
  ],
});

describe("filterQuery", () => {
  it("names each filter that is set, and leaves out the empty ones and the defaults", () => {
    const params = [param("search"), param("maker"), status];
    const fields = { search: { raw: "rye & spelt" }, maker: { raw: " " }, status: { raw: "todo" } };
    expect(filterQuery(params, fields)).toBe("search=rye+%26+spelt");
    expect(filterQuery(params, { ...fields, status: { raw: "done" } })).toBe("search=rye+%26+spelt&status=done");
  });

  it("writes a switch only when it differs from its default", () => {
    const off = param("late", { type: "boolean" });
    const on = param("open", { type: "boolean", default: "true" });
    expect(filterQuery([off, on], { late: { raw: "" }, open: { raw: "true" } })).toBe("");
    expect(filterQuery([off, on], { late: { raw: "true" }, open: { raw: "" } })).toBe("late=true&open=false");
  });

  it("leaves out a filter its condition hides", () => {
    const grams = param("grams", { type: "integer", when: { param: "search", op: "ne", value: "" } });
    expect(filterQuery([param("search"), grams], { search: { raw: "" }, grams: { raw: "500" } })).toBe("");
  });
});

describe("fieldsFromQuery", () => {
  const tags = param("tags", { source: "lookup", multiple: true, default: "all" });

  it("reads back what filterQuery writes", () => {
    const params = [
      param("search"),
      param("grams", { type: "integer" }),
      param("since", { type: "datetime" }),
      param("late", { type: "boolean" }),
      status,
      tags,
      param("lines", { type: "group", fields: [param("item")] }),
    ];
    const fields = {
      search: { raw: "a=b&c" },
      grams: { raw: "500" },
      since: { raw: "2027-01-04T08:00:00" },
      late: { raw: "true" },
      status: { raw: "done" },
      tags: { raw: "", values: ["rye", "spelt"] },
      lines: { raw: "", rows: [{ item: "flour" }] },
    };
    expect(fieldsFromQuery(params, filterQuery(params, fields))).toEqual(fields);
  });

  it("tells a multi-select with nothing picked from an untouched one", () => {
    expect(filterQuery([tags], { tags: { raw: "", values: [] } })).toBe("tags=");
    expect(fieldsFromQuery([tags], "tags=")).toEqual({ tags: { raw: "", values: [] } });
    expect(fieldsFromQuery([tags], "")).toEqual({});
  });

  it("ignores a filter the formula doesn't have, and a value its parameter can't take", () => {
    const params = [status, param("grams", { type: "integer" }), param("on", { type: "date" })];
    expect(fieldsFromQuery(params, "gone=1&status=burnt&grams=heavy&on=monday")).toEqual({ status: { raw: "todo" } });
  });

  it("takes a day and time as people and agents write it", () => {
    const since = param("since", { type: "datetime" });
    expect(fieldsFromQuery([since], "since=2027-01-04 08:00:00")).toEqual({ since: { raw: "2027-01-04T08:00:00" } });
  });
});
