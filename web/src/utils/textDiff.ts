/** Reads what the changes list sends in place of a long text: a cut value, and the comparison of two versions. */

import type { CutValue, DiffLine, TextDiff } from "../api/changes";

/** A line of a comparison, or the place of a run of kept lines the comparison leaves out, with how many. */
export type DiffPart = DiffLine | { kind: "fold"; count: number };

export function isCutValue(value: unknown): value is CutValue {
  return typeof value === "object" && value !== null && (value as CutValue).truncated === true;
}

/** Returns the excerpt of a cut value, with … on each side where the text continues. A cut value that has no
 *  excerpt gives an empty string. */
export function cutValueText(cut: CutValue): string {
  if (!cut.excerpt) return "";
  const start = cut.excerpt_start ?? 1;
  // Positions are in characters. A string's length counts some characters twice, so the excerpt is spread first.
  const end = start - 1 + [...cut.excerpt].length;
  return (start > 1 ? "…" : "") + cut.excerpt + (end < cut.length ? "…" : "");
}

/**
 * Lays a comparison out for reading, top to bottom: the lines of each of its passages, and between them a fold
 * counting the kept lines left out, before the first passage and after the last one too.
 */
export function diffParts(diff: TextDiff): DiffPart[] {
  const parts: DiffPart[] = [];
  // The next line of the new text not yet laid out, counted from 1.
  let next = 1;
  for (const hunk of diff.hunks) {
    if (hunk.new_start > next) parts.push({ kind: "fold", count: hunk.new_start - next });
    parts.push(...hunk.lines);
    next = hunk.new_start + hunk.lines.filter((line) => line.kind !== "removed").length;
  }
  if (diff.new_lines >= next) parts.push({ kind: "fold", count: diff.new_lines - next + 1 });
  return parts;
}
