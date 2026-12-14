/** How a formula view presents its result columns to a reader: the name shown for each one, and its values in
 *  the reader's own writing of dates and numbers. Text and config in, text out: nothing here draws. */

import type { DisplayColumn, FormulaDisplay } from "../api/formulas";

export type ValueFormat = NonNullable<DisplayColumn["format"]>;

/** Turns a column's name into words: underscores become spaces, and the first letter a capital. */
export function humanizeColumnName(name: string): string {
  const words = name.replace(/_+/g, " ").trim();
  if (words === "") return name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a view says of its columns, asked by column name. */
export interface ColumnPresentation {
  /** The text shown where the column is named: its label, or its name turned into words. */
  label: (column: string) => string;
  format: (column: string) => ValueFormat | undefined;
}

/** Reads a view's display config into a presentation. A view with no config still gets readable names. */
export function columnPresentation(display: FormulaDisplay | null | undefined): ColumnPresentation {
  const byName = new Map((display?.columns ?? []).map((column) => [column.column, column]));
  return {
    label: (column) => byName.get(column)?.label || humanizeColumnName(column),
    format: (column) => byName.get(column)?.format,
  };
}

/** A value ready to show: text, or a yes/no mark the caller draws. */
export type ShownValue = { kind: "text"; text: string } | { kind: "mark"; yes: boolean };

const dateText = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

/** Writes a stored day, or day and time, the way a locale does. A "date" is taken as written, with no time zone
 *  applied: a time typed as 18:40 reads 18:40. A "timestamp" is a UTC moment (what SQLite's CURRENT_TIMESTAMP
 *  writes) shown in `timeZone`, the reader's when left out; a day alone stays that day. Text that is not a real
 *  date comes back unchanged. */
function showDate(text: string, locale: string | undefined, utcMoment: boolean, timeZone: string | undefined): string {
  const parts = dateText.exec(text.trim());
  if (!parts) return text;
  const [year, month, day, hour, minute, second] = parts.slice(1).map((part) => (part ? Number(part) : 0));
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // A day the calendar does not have (a 31st of February) rolls over to another month.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return text;
  const withTime = parts[4] !== undefined;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {}),
    timeZone: utcMoment && withTime ? timeZone : "UTC",
  }).format(date);
}

/** Writes a number with a locale's separators, keeping every decimal it has. Anything else comes back unchanged. */
function showNumber(value: unknown, locale: string | undefined): string {
  const text = String(value);
  const number = typeof value === "number" ? value : text.trim() === "" ? Number.NaN : Number(text);
  if (!Number.isFinite(number)) return text;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(number);
}

/** Reads a stored 0/1 (or true/false) as a yes or a no; anything else is not a boolean. */
function readBoolean(value: unknown): boolean | null {
  if (value === 1 || value === true || value === "1" || value === "true") return true;
  if (value === 0 || value === false || value === "0" || value === "false") return false;
  return null;
}

/**
 * Prepares a value that is not NULL for showing, under its column's format. A value its format cannot read (a
 * date column holding "soon", a boolean column holding 7) shows as it is stored.
 *
 * `locale` and `timeZone` are the reader's when left out.
 */
export function showValue(
  value: unknown,
  format: ValueFormat | undefined,
  locale?: string,
  timeZone?: string,
): ShownValue {
  if (format === "boolean") {
    const yes = readBoolean(value);
    if (yes !== null) return { kind: "mark", yes };
  }
  if (format === "date" || format === "timestamp") {
    return { kind: "text", text: showDate(String(value), locale, format === "timestamp", timeZone) };
  }
  if (format === "number") return { kind: "text", text: showNumber(value, locale) };
  return { kind: "text", text: String(value) };
}
