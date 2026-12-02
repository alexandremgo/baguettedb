/** Helpers for what the changes list sends in place of a long text: a cut value, and the diff of a column. */

import type { CutValue, DiffLine, TextDiff } from "../api/changes";

/**
 * One part of a diff to display: a line of the diff, or a fold.
 *
 * A fold stands for unchanged lines that the diff does not have. `count` is their number, and `start` is the line
 * number (starting at 1) of the first of them in the new text.
 */
export type DiffPart = DiffLine | DiffFold;

export interface DiffFold {
  kind: "fold";
  count: number;
  start: number;
}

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
 * Returns the parts of a diff in display order: the lines of each hunk, with a fold wherever unchanged lines are
 * missing. There can be a fold before the first hunk, between two hunks, and after the last one.
 */
export function diffParts(diff: TextDiff): DiffPart[] {
  const parts: DiffPart[] = [];
  // The number of the next line of the new text that is not in the parts yet. It starts at 1.
  let next = 1;
  for (const hunk of diff.hunks) {
    if (hunk.new_start > next) parts.push({ kind: "fold", count: hunk.new_start - next, start: next });
    parts.push(...hunk.lines);
    next = hunk.new_start + hunk.lines.filter((line) => line.kind !== "removed").length;
  }
  if (diff.new_lines >= next) parts.push({ kind: "fold", count: diff.new_lines - next + 1, start: next });
  return parts;
}

/**
 * Returns the unchanged lines that a fold stands for, read from the whole new text. An unchanged line is the same
 * in the old and in the new text, so the new text has all of them.
 */
export function foldLines(fold: DiffFold, newText: string): DiffLine[] {
  // An empty text has no line, where splitting it would give one empty line.
  const lines = newText === "" ? [] : newText.split("\n");
  return lines.slice(fold.start - 1, fold.start - 1 + fold.count).map((text) => ({ kind: "same", text }));
}
