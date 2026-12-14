import { describe, expect, it } from "vitest";
import { columnPresentation, humanizeColumnName, showValue } from "./columnDisplay";

/** The text a value shows as, for the tests that expect text. */
function text(
  value: unknown,
  format: "date" | "timestamp" | "number" | "boolean" | "markdown" | undefined,
  locale: string,
  timeZone?: string,
) {
  const shown = showValue(value, format, locale, timeZone);
  return shown.kind === "text" ? shown.text : `mark:${shown.yes}`;
}

describe("humanizeColumnName", () => {
  it("turns underscores into spaces and starts with a capital", () => {
    expect(humanizeColumnName("paid_by")).toBe("Paid by");
    expect(humanizeColumnName("total_amount")).toBe("Total amount");
  });

  it("leaves a name that is already words alone, but for its first letter", () => {
    expect(humanizeColumnName("flour")).toBe("Flour");
    expect(humanizeColumnName("Loaves baked")).toBe("Loaves baked");
  });

  it("keeps a name made of underscores only", () => {
    expect(humanizeColumnName("_")).toBe("_");
  });
});

describe("columnPresentation", () => {
  const presentation = columnPresentation({
    mode: "table",
    columns: [
      { column: "total_amount", label: "Total" },
      { column: "baked_on", format: "date" },
    ],
  });

  it("prefers a column's label to its name", () => {
    expect(presentation.label("total_amount")).toBe("Total");
  });

  it("turns the name of a column without a label into words", () => {
    expect(presentation.label("baked_on")).toBe("Baked on");
    expect(presentation.label("paid_by")).toBe("Paid by");
  });

  it("gives a column's format, and none for a column the config leaves out", () => {
    expect(presentation.format("baked_on")).toBe("date");
    expect(presentation.format("paid_by")).toBeUndefined();
  });

  it("names the columns of a view with no display config", () => {
    expect(columnPresentation(null).label("last_baked")).toBe("Last baked");
  });
});

describe("showValue", () => {
  it("writes a day the way the locale does", () => {
    expect(text("2026-08-26", "date", "en-GB")).toBe("26 Aug 2026");
    expect(text("2026-08-26", "date", "en-US")).toBe("Aug 26, 2026");
  });

  it("writes a day and time as stored, with no time zone applied", () => {
    expect(text("2026-11-25 18:40:46", "date", "en-GB")).toBe("25 Nov 2026, 18:40");
    expect(text("2026-11-25T06:05", "date", "en-GB")).toBe("25 Nov 2026, 06:05");
  });

  it("writes a timestamp as a UTC moment in the reader's time zone", () => {
    expect(text("2026-11-25 18:40:46", "timestamp", "en-GB", "Europe/Paris")).toBe("25 Nov 2026, 19:40");
    expect(text("2026-11-25 23:30:00", "timestamp", "en-GB", "Europe/Paris")).toBe("26 Nov 2026, 00:30");
    expect(text("2026-07-01 18:40:00", "timestamp", "en-US", "America/New_York")).toBe("Jul 1, 2026, 2:40 PM");
  });

  it("keeps a timestamp holding a day alone on that day", () => {
    expect(text("2026-11-25", "timestamp", "en-GB", "America/New_York")).toBe("25 Nov 2026");
  });

  it("leaves text that is not a date as it is", () => {
    expect(text("soon", "date", "en-GB")).toBe("soon");
    expect(text("2026-02-31", "date", "en-GB")).toBe("2026-02-31");
  });

  it("writes a number with the locale's separators and all its decimals", () => {
    expect(text(1234567.5, "number", "en-US")).toBe("1,234,567.5");
    expect(text(1234567.5, "number", "de-DE")).toBe("1.234.567,5");
    expect(text("29.125", "number", "en-US")).toBe("29.125");
  });

  it("leaves text that is not a number as it is", () => {
    expect(text("a dozen", "number", "en-US")).toBe("a dozen");
    expect(text("", "number", "en-US")).toBe("");
  });

  it("reads 0 and 1 as a no and a yes", () => {
    expect(showValue(1, "boolean")).toEqual({ kind: "mark", yes: true });
    expect(showValue(0, "boolean")).toEqual({ kind: "mark", yes: false });
    expect(showValue("true", "boolean")).toEqual({ kind: "mark", yes: true });
  });

  it("shows a value a boolean column cannot read as it is", () => {
    expect(showValue(7, "boolean")).toEqual({ kind: "text", text: "7" });
  });

  it("shows a value without a format as its text", () => {
    expect(text(12, undefined, "en-US")).toBe("12");
    expect(text("**Rye**", "markdown", "en-US")).toBe("**Rye**");
  });
});
