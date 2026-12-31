/** The sentences that say what a drop loses for good, before it runs and once it is undone. */

import type { DataLoss } from "../api/databases";

const count = new Intl.NumberFormat("en");

/** Says what a drop would lose. */
export function lossSentence({ table_name, column, row_count, restorable_rows }: DataLoss): string {
  const [dropped, what] =
    column === undefined ? [`the table ${table_name}`, "rows"] : [`the column ${column} of ${table_name}`, "values"];
  const lost = `${count.format(row_count - restorable_rows)} of its ${count.format(row_count)} ${what}`;
  return `This removes ${dropped}. ${lost} would be lost for good: at most ${count.format(restorable_rows)} can be restored.`;
}

/** Returns what is missing after a drop, such as "2,000 of the 12,000 rows of loaves". */
function missingPart({ table_name, column, row_count, restorable_rows }: DataLoss): string {
  const from = column === undefined ? `rows of ${table_name}` : `values of ${column} in ${table_name}`;
  return `${count.format(row_count - restorable_rows)} of the ${count.format(row_count)} ${from}`;
}

/** Says what is missing once drops are undone, or returns null when nothing is. */
export function missingSentence(losses: DataLoss[] | undefined): string | null {
  if (!losses || losses.length === 0) return null;
  return `${losses.map(missingPart).join(", and ")} couldn't be restored.`;
}
