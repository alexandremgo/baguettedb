import { describe, expect, it } from "vitest";
import { groupColumnTotal } from "./groupTotals";

describe("groupColumnTotal", () => {
  it("sums a field across the rows", () => {
    expect(groupColumnTotal([{ amount: "75" }, { amount: "75" }], "amount")).toBe(150);
  });

  it("rounds to the most decimals a value has", () => {
    expect(groupColumnTotal([{ amount: "0.1" }, { amount: "0.2" }], "amount")).toBe(0.3);
    expect(groupColumnTotal([{ amount: "12.50" }, { amount: "3.255" }], "amount")).toBe(15.755);
  });

  it("leaves out blank and unreadable values", () => {
    expect(groupColumnTotal([{ amount: "4" }, { amount: "" }, {}, { amount: "abc" }], "amount")).toBe(4);
  });

  it("is null when no row holds a number", () => {
    expect(groupColumnTotal([{ amount: "" }, { member: "3" }], "amount")).toBeNull();
    expect(groupColumnTotal([], "amount")).toBeNull();
  });
});
