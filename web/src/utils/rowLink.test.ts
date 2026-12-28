import { expect, it } from "vitest";
import { parseRowId, readFilters, viewLink, writeFilters } from "./rowLink";

it("reads a rowid, and nothing else", () => {
  expect(["7", "-2", "0"].map(parseRowId)).toEqual([7, -2, 0]);
  expect([null, "", "rye", "7.5", "1e3", " 7", "99999999999999999999"].map(parseRowId)).toEqual(Array(7).fill(null));
});

const page = "https://bakery.test/bdbs/b1";

it("names the view, even when the page shows it for being the first", () => {
  expect(viewLink(page, { id: "f1" }, null)).toBe(`${page}?view=f1`);
});

it("opens the row asked for, and none when there is none", () => {
  expect(viewLink(`${page}?view=f1`, { id: "f1" }, 7)).toBe(`${page}?view=f1&row=7`);
  expect(viewLink(`${page}?view=f1&row=7`, { id: "f1" }, null)).toBe(`${page}?view=f1`);
});

it("asks for hidden views only to show one", () => {
  expect(viewLink(`${page}?hidden=1&view=f1`, { id: "f1" }, null)).toBe(`${page}?view=f1`);
  expect(viewLink(page, { id: "f1", hidden: true }, null)).toBe(`${page}?view=f1&hidden=1`);
});

it("reads the view's filters apart from the page's own parameters", () => {
  const params = new URLSearchParams("view=f1&row=7&p.row=3&p.search=rye&p.tags=a&p.tags=b");
  expect(readFilters(params)).toBe("row=3&search=rye&tags=a&tags=b");
});

it("replaces the view's filters, and nothing else", () => {
  const params = new URLSearchParams("view=f1&p.tags=a&p.tags=b&p.search=rye");
  writeFilters(params, "search=spelt");
  expect(params.toString()).toBe("view=f1&p.search=spelt");
  writeFilters(params, "");
  expect(params.toString()).toBe("view=f1");
});

it("keeps the filters in a view's link", () => {
  expect(viewLink(`${page}?view=f1&p.search=rye`, { id: "f1" }, 7)).toBe(`${page}?view=f1&p.search=rye&row=7`);
  expect(viewLink(`${page}?view=gone&p.search=rye&day=2027-01-04`, { id: "f1" }, null)).toBe(`${page}?view=f1`);
});
