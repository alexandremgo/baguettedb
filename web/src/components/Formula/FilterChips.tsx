/** A view's filters as a row of chips: each shows its param's label and, once set, its value, with a × that clears it.
 *  A click on a chip opens the filter form, where several can change before one run. A filter with a default has no ×,
 *  since clearing it would run with the default all the same, and neither has a required one. */

import type { FormulaParam } from "../../api/formulas";
import { useLookupLabel } from "../../hooks/useFormulas";
import { showValue } from "../../utils/columnDisplay";
import { X } from "../icons";
import { filterIsSet, hasMultiDefault, type ParamFieldValue } from "./params";
import styles from "./FilterChips.module.css";

interface FilterChipsProps {
  bdbId: string;
  /** The filters to show, in the form's order: conditionally hidden ones are left out by the caller. */
  params: FormulaParam[];
  fields: Record<string, ParamFieldValue>;
  labelFor: (name: string) => string;
  /** Whether the filter form is open, which the chips reflect. */
  open: boolean;
  onOpen: () => void;
  onClear: (name: string) => void;
}

export function FilterChips({ bdbId, params, fields, labelFor, open, onOpen, onClear }: FilterChipsProps) {
  return (
    <div className={styles.chips} role="group" aria-label="Filters">
      {params.map((param) => (
        <FilterChip
          key={param.name}
          bdbId={bdbId}
          param={param}
          field={fields[param.name]}
          label={labelFor(param.name)}
          open={open}
          onOpen={onOpen}
          onClear={() => onClear(param.name)}
        />
      ))}
    </div>
  );
}

interface FilterChipProps {
  bdbId: string;
  param: FormulaParam;
  field: ParamFieldValue | undefined;
  label: string;
  open: boolean;
  onOpen: () => void;
  onClear: () => void;
}

function FilterChip({ bdbId, param, field, label, open, onOpen, onClear }: FilterChipProps) {
  // An untouched multi-select with a declared default still narrows the run, so its chip shows that default.
  const defaulted = !filterIsSet(param, field) && param.multiple === true && hasMultiDefault(param);
  const shownField = defaulted
    ? { raw: "", values: param.default === "all" ? undefined : (param.defaults ?? []).map(String) }
    : field;
  const set = filterIsSet(param, field) || defaulted;
  const value = useChipValue(bdbId, param, set ? shownField : undefined, param.default === "all" && defaulted);
  // Clearing would bring a default back, and a required filter can't run empty, so neither gets a ×.
  const clearable = set && !defaulted && param.default == null && param.optional === true;
  return (
    <span className={[styles.chip, set ? styles.chipSet : "", clearable ? styles.chipClearable : ""].join(" ")}>
      <button
        type="button"
        className={styles.chipButton}
        aria-expanded={open}
        onClick={onOpen}
        title={set ? `${label}: ${value}` : label}
      >
        <span className={styles.chipLabel}>{set ? `${label}:` : label}</span>
        {set && <span className={styles.chipValue}>{value}</span>}
      </button>
      {clearable && (
        <button type="button" className={styles.clear} aria-label={`Clear ${label}`} onClick={onClear}>
          <X size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/** Returns the text a set filter shows: a pick's label rather than its stored value, a day or time the reader's way,
 *  "Yes" for a switch, "All" for a default of every option, and a count for several picks or rows. An empty string
 *  when field is unset. */
function useChipValue(
  bdbId: string,
  param: FormulaParam,
  field: ParamFieldValue | undefined,
  all = false,
): string {
  // A lookup holding one pick fetches that row's label: the picker's options page may not hold it.
  const picked = param.multiple ? (field?.values?.length === 1 ? field.values[0] : undefined) : field?.raw;
  const { data: lookupLabel } = useLookupLabel(
    bdbId,
    field !== undefined && param.source === "lookup" ? param.lookup : undefined,
    picked,
  );
  if (!field) return "";
  if (all) return "All";
  if (param.type === "boolean") return "Yes";
  if (param.type === "group") return `${field.rows?.length ?? 0} rows`;
  if (param.multiple && (field.values?.length ?? 0) !== 1) return `${field.values?.length ?? 0} picked`;
  const raw = picked ?? "";
  if (param.source === "lookup") return lookupLabel ?? raw;
  const own = param.options?.find((o) => o.value === raw)?.label;
  if (own) return own;
  if (param.type === "date" || param.type === "datetime") {
    const shown = showValue(raw, "date");
    return shown.kind === "text" ? shown.text : raw;
  }
  if (param.type === "time") return showTime(raw);
  return raw;
}

/** Writes an "HH:MM" or "HH:MM:SS" time the reader's way ("6:40 PM" or "18:40"); anything else comes back as it is. */
function showTime(raw: string): string {
  const parts = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!parts) return raw;
  const [hour, minute, second] = parts.slice(1).map((part) => (part ? Number(part) : 0));
  if (hour > 23 || minute > 59 || second > 59) return raw;
  return new Intl.DateTimeFormat(undefined, { timeStyle: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(1970, 0, 1, hour, minute, second)),
  );
}
