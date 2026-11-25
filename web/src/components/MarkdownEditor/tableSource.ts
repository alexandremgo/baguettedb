/** Reads the source of a markdown table: its rows, its column alignments, and the inline marks of a cell. Text in,
 *  data out, so the rendering can be checked without a document. */

export interface SourceCell {
  text: string;
  /** Where the cell's text starts, counted from the start of the table's source. */
  offset: number;
}

export type Alignment = "left" | "center" | "right" | null;

/** Splits one table row into its cells. A pipe written `\|` belongs to its cell. */
export function splitRow(line: string, lineOffset: number): SourceCell[] {
  const cells: SourceCell[] = [];
  let start = 0;
  while (start < line.length && line[start] === " ") start++;
  if (line[start] === "|") start++;
  let cellStart = start;
  for (let i = start; i <= line.length; i++) {
    const atEnd = i === line.length;
    if (!atEnd && !(line[i] === "|" && line[i - 1] !== "\\")) continue;
    const raw = line.slice(cellStart, i);
    // What follows the closing pipe of a row is not a cell.
    if (!(atEnd && raw.trim() === "")) {
      cells.push({
        text: raw.trim().replace(/\\\|/g, "|"),
        offset: lineOffset + cellStart + (raw.length - raw.trimStart().length),
      });
    }
    cellStart = i + 1;
  }
  return cells;
}

/** The alignment a delimiter cell (`:---`, `---:`, `:---:`) gives its column. */
export function alignmentOf(delimiter: string): Alignment {
  const left = delimiter.startsWith(":");
  const right = delimiter.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  return left ? "left" : null;
}

export interface InlinePart {
  kind: "text" | "strong" | "em" | "code" | "link";
  text: string;
}

const inlineMarks = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s](?:[^*]*[^*\s])?\*|_[^_\s](?:[^_]*[^_\s])?_)/;

/** Splits a cell's text into the parts a grid renders differently: bold, italics, code and a link's text. The marks
 *  themselves are left out, as is a link's address. */
export function inlineParts(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  for (const piece of text.split(inlineMarks)) {
    if (piece === "") continue;
    if (piece.length > 4 && piece.startsWith("**") && piece.endsWith("**")) {
      parts.push({ kind: "strong", text: piece.slice(2, -2) });
    } else if (piece.length > 2 && piece.startsWith("`") && piece.endsWith("`")) {
      parts.push({ kind: "code", text: piece.slice(1, -1) });
    } else if (piece.startsWith("[") && piece.endsWith(")") && piece.includes("](")) {
      parts.push({ kind: "link", text: piece.slice(1, piece.indexOf("](")) });
    } else if (/^(\*[^*]+\*|_[^_]+_)$/.test(piece)) {
      parts.push({ kind: "em", text: piece.slice(1, -1) });
    } else {
      parts.push({ kind: "text", text: piece });
    }
  }
  return parts;
}
