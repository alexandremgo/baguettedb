/**
 * A row detail's single row as a record: one field per column, its name beside its value, and the long texts after the
 * others, each under its name across the whole width. A field named like a param of the opening view's edit action is
 * edited where it stands — a short value as a table cell is, a long text in an editor that takes its place — and saved
 * through that action, seeded from the row as the opening view holds it, exactly as the edit dialog is.
 */

import { useImperativeHandle, useRef, type Ref } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Column, Value } from "../../api/databases";
import { markdownColumns, type Formula } from "../../api/formulas";
import { useRunFormula } from "../../hooks/useFormulas";
import { isNullValue, parseStructuredValue } from "../../utils/cellValue";
import { columnPresentation, showValue } from "../../utils/columnDisplay";
import { Pencil } from "../icons";
import { Markdown } from "../Markdown";
import { StructuredCell } from "../StructuredCell";
import { YesNoMark } from "../YesNoMark";
import { promptParamsOf, selectionParams } from "./actions";
import { type RecordEdit, recordEditParams } from "./cells";
import { InlineCell } from "./InlineCell";
import { LongTextField, type LongTextFieldHandle } from "./LongTextField";
import { isLongTextParam, seedRaw } from "./params";
import { freshRowValues } from "./rowCache";
import { useCellWrites } from "./useCellWrites";
import styles from "./FormulaRecordCard.module.css";

/** How many characters a value has before it reads as a long text, shown under its name across the whole width. */
const LONG_TEXT = 100;

/** What a dialog asks of the record it shows before closing. */
export interface RecordCardHandle {
  /** Ends any edit in progress, saving what changed. Returns true when there was none; otherwise false, `then`
   *  running once the edit has ended, and not at all if its save is held or refused. */
  leave: (then: () => void) => boolean;
  /** Whether a field is being edited with text not saved yet. */
  hasChanges: () => boolean;
}

interface FormulaRecordCardProps {
  ref?: Ref<RecordCardHandle>;
  bdbId: string;
  /** The detail view the record is the result of. */
  formula: Formula;
  columns: Column[];
  row: Value[];
  rowId: number;
  /** When the record was last loaded: it changes with each load, and only then. */
  loadedAt: number;
  edit?: RecordEdit;
}

export function FormulaRecordCard({
  ref,
  bdbId,
  formula,
  columns,
  row,
  rowId,
  loadedAt,
  edit,
}: FormulaRecordCardProps) {
  const queryClient = useQueryClient();
  const run = useRunFormula(bdbId);
  const markdown = markdownColumns(formula.display);
  const presentation = columnPresentation(formula.display);
  const writes = useCellWrites({
    bdbId,
    run,
    selection: (action, id) => selectionParams(action, id, edit?.parentRowId),
    labelFor: presentation.label,
    loadedAt,
  });
  const editParams = recordEditParams(edit, edit ? promptParamsOf(edit.action) : []);
  const rowValues = edit?.rowValues ?? {};
  const longTexts = useRef(new Map<string, LongTextFieldHandle>());

  useImperativeHandle(ref, () => ({
    leave: (then) => {
      const open = [...longTexts.current.values()].filter((field) => field.isEditing());
      open.forEach((field, i) => field.leave(i === 0 ? then : undefined));
      return open.length === 0;
    },
    hasChanges: () => [...longTexts.current.values()].some((field) => field.hasChanges()),
  }));

  const fields = columns.map((col, colIndex) => {
        const cell = row[colIndex];
        const isNull = !cell || isNullValue(cell.value);
        const asMarkdown = markdown.has(col.name);
        const label = presentation.label(col.name);
        const param = editParams.get(col.name);

        let value;
        if (param && isLongTextParam(param)) {
          value = (
            <dd className={styles.value}>
              <LongTextField
                ref={(handle) => {
                  if (handle) longTexts.current.set(col.name, handle);
                  else longTexts.current.delete(col.name);
                }}
                bdbId={bdbId}
                param={param}
                label={label}
                stored={seedRaw(rowValues[col.name], param.type)}
                draftKey={[bdbId, edit!.action.id, rowId, edit!.parentRowId ?? "", "field", param.name].join(":")}
                renderResting={(text) => (asMarkdown ? <Markdown text={text} /> : text)}
                loadCurrent={async () => {
                  const fresh = await freshRowValues(queryClient, bdbId, edit!.viewId, rowId);
                  return fresh ? seedRaw(fresh[col.name], param.type) : null;
                }}
                save={(text) => writes.save(rowId, rowValues, { action: edit!.action, param, column: col.name }, text)}
                loadedAt={loadedAt}
              />
            </dd>
          );
        } else if (param) {
          value = (
            <dd className={styles.value}>
              <InlineCell
                bdbId={bdbId}
                param={param}
                label={label}
                format={presentation.format(col.name)}
                value={cell?.value ?? null}
                editValue={rowValues[col.name] ?? null}
                inFlow
                rowId={rowId}
                pendingRaw={writes.pendingRaw(rowId, col.name)}
                failure={writes.failure(rowId, col.name)}
                onCommit={(raw) =>
                  writes.commit(rowId, rowValues, { action: edit!.action, param, column: col.name }, raw)
                }
                onDismissFailure={() => writes.dismissFailure(rowId, col.name)}
              />
            </dd>
          );
        } else if (isNull) {
          value = <dd className={styles.null}>Empty</dd>;
        } else {
          const structured = asMarkdown ? null : parseStructuredValue(cell.value);
          const shown = asMarkdown || structured ? null : showValue(cell.value, presentation.format(col.name));
          value = (
            <dd className={styles.value}>
              {asMarkdown ? (
                <Markdown text={String(cell.value ?? "")} />
              ) : structured ? (
                <StructuredCell value={structured} wrap />
              ) : shown?.kind === "mark" ? (
                <YesNoMark yes={shown.yes} />
              ) : (
                shown?.text
              )}
            </dd>
          );
        }

        // A long text, edited or read, takes the whole width under its name, after the short fields.
        const text = isNull ? "" : String(cell.value);
        const wide =
          (param != null && isLongTextParam(param)) || asMarkdown || text.length > LONG_TEXT || text.includes("\n");

        return {
          wide,
          node: (
            <div key={`${col.name}-${colIndex}`} className={wide ? styles.fieldWide : styles.field}>
              <dt className={styles.label}>
                {label}
                {param && <Pencil size={11} className={styles.editableMark} role="img" aria-label="Editable" />}
              </dt>
              {value}
            </div>
          ),
        };
      });

  return (
    <dl className={styles.record}>
      {fields.filter((field) => !field.wide).map((field) => field.node)}
      {fields.filter((field) => field.wide).map((field) => field.node)}
    </dl>
  );
}
