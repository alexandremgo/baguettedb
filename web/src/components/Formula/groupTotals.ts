/** The totals a repeated group shows under its numeric fields. */

/** Returns the decimals a typed number is written with ("12.50" has 2). */
function decimalsOf(raw: string): number {
  const dot = raw.indexOf(".");
  return dot === -1 ? 0 : raw.length - dot - 1;
}

/**
 * Sums the values typed in one field across a group's rows, rounded to the most decimals any of them has, so that
 * 0.1 and 0.2 make 0.3. Blank and unreadable values are left out; null when no row holds a number.
 */
export function groupColumnTotal(rows: Record<string, string>[], field: string): number | null {
  let total = 0;
  let decimals = 0;
  let counted = 0;
  for (const row of rows) {
    const raw = (row[field] ?? "").trim();
    const value = raw === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(value)) continue;
    total += value;
    decimals = Math.max(decimals, decimalsOf(raw));
    counted++;
  }
  return counted === 0 ? null : Number(total.toFixed(decimals));
}
