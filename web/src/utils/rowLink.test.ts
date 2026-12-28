import { expect, it } from "vitest";
import { parseRowId } from "./rowLink";

it("reads a rowid, and nothing else", () => {
  expect(["7", "-2", "0"].map(parseRowId)).toEqual([7, -2, 0]);
  expect([null, "", "rye", "7.5", "1e3", " 7", "99999999999999999999"].map(parseRowId)).toEqual(Array(7).fill(null));
});
