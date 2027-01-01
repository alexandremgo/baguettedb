import { describe, expect, it } from "vitest";
import { lossSentence, lostSentence, missingSentence } from "./dataLoss";

const table = { table_name: "loaves", row_count: 12000, saved_rows: 10000 };
const column = { table_name: "ovens", column: "heat", row_count: 10001, saved_rows: 10000 };

describe("lossSentence", () => {
  it("says how many rows of a table would be lost", () => {
    expect(lossSentence(table)).toBe(
      "This removes the table loaves. 2,000 of its 12,000 rows would be lost for good: only the first 10,000 can be restored.",
    );
  });

  it("says how many values of a column would be lost", () => {
    expect(lossSentence(column)).toBe(
      "This removes the column heat of ovens. 1 of its 10,001 values would be lost for good: " +
        "only the first 10,000 can be restored.",
    );
  });
});

describe("lostSentence", () => {
  it("says what a drop has lost", () => {
    expect(lostSentence(table)).toBe(
      "Lost for good: 2,000 of the 12,000 rows of loaves. Reverting this drop only brings back the others.",
    );
  });
});

describe("missingSentence", () => {
  it("returns null when nothing is missing", () => {
    expect(missingSentence(undefined)).toBeNull();
    expect(missingSentence([])).toBeNull();
  });

  it("lists what each drop is missing", () => {
    expect(missingSentence([table, column])).toBe(
      "2,000 of the 12,000 rows of loaves, and 1 of the 10,001 values of heat in ovens couldn't be restored.",
    );
  });
});
