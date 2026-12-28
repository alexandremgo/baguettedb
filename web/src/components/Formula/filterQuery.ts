/** A view's filters as a query string, one parameter per filter under the formula's own parameter name, so a link or a
 *  reload shows the view filtered the same way. */

import type { FormulaParam } from "../../api/formulas";
import { fromISODay } from "../../utils/calendar";
import { defaultFields, type ParamFieldValue, paramVisible, seedRaw } from "./params";

/** Returns the filters set in fields as a query string: those that change what the view runs with, so a filter left
 *  empty or at its default is absent. A multi-select repeats its parameter, once per pick, and has it once and empty
 *  when nothing is picked. A group's rows are JSON. */
export function filterQuery(promptParams: FormulaParam[], fields: Record<string, ParamFieldValue>): string {
  const query = new URLSearchParams();
  for (const param of promptParams) {
    const field = fields[param.name];
    if (!field || !paramVisible(param, promptParams, fields)) continue;
    if (param.type === "group") {
      const rows = (field.rows ?? []).filter((row) => Object.values(row).some((v) => v.trim() !== ""));
      if (rows.length > 0) query.append(param.name, JSON.stringify(rows));
    } else if (param.multiple) {
      if (field.values?.length === 0) query.append(param.name, "");
      for (const value of field.values ?? []) query.append(param.name, value);
    } else if (param.type === "boolean") {
      const on = field.raw === "true";
      if (on !== (param.default === "true")) query.append(param.name, String(on));
    } else if (field.raw.trim() !== "" && field.raw !== seedRaw(param.default, param.type)) {
      query.append(param.name, field.raw);
    }
  }
  return query.toString();
}

/** Returns the form fields of a view opened with the filters of query, the others at their defaults. A filter the
 *  formula doesn't have, or a value its parameter can't take, is ignored: an old link still opens the view. */
export function fieldsFromQuery(promptParams: FormulaParam[], query: string): Record<string, ParamFieldValue> {
  const fields = defaultFields(promptParams);
  const filters = new URLSearchParams(query);
  for (const param of promptParams) {
    const values = filters.getAll(param.name);
    if (values.length === 0) continue;
    if (param.type === "group") {
      const rows = parseRows(values[0]);
      if (rows) fields[param.name] = { raw: "", rows };
    } else if (param.multiple) {
      const picks = values.filter((v) => takes(param, v));
      if (picks.length > 0 || values.every((v) => v === "")) {
        fields[param.name] = { raw: "", values: [...new Set(picks)] };
      }
    } else if (takes(param, values[0])) {
      fields[param.name] = { raw: seedRaw(values[0], param.type) };
    }
  }
  return fields;
}

/** Reports whether param can take value, written as text: one of its options, a number, a day, a switch's state. */
function takes(param: FormulaParam, value: string): boolean {
  if (value.trim() === "") return false;
  if (param.options) return param.options.some((o) => o.value === value);
  switch (param.type) {
    case "integer":
    case "float":
      return Number.isFinite(Number(value));
    case "boolean":
      return /^(true|false|1|0)$/.test(value);
    case "date":
      return fromISODay(value) !== undefined;
    default:
      return true;
  }
}

/** Reads a group's rows from JSON, each a map of field name to text; undefined when it is anything else. */
function parseRows(json: string): Record<string, string>[] | undefined {
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  return rows
    .filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null && !Array.isArray(row))
    .map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, String(value ?? "")])));
}
