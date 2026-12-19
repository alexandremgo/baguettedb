/**
 * Makes rendered markdown show the line returns as they were typed. Standard markdown joins the lines of a paragraph
 * into one and takes any number of blank lines for a single paragraph break: here each line starts on a line of its
 * own, and each blank line between two blocks shows as one.
 */

/** A node of the parsed markdown, with what this step reads and writes of it. */
interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  position?: { start: { line: number }; end: { line: number } };
  data?: object;
}

/** The nodes that hold blocks, one under another. */
const blockHolders = new Set(["root", "blockquote", "list", "listItem"]);

/** Returns how many blank lines were typed between a block and the one after it. */
function blankLinesBetween(before: MarkdownNode, after: MarkdownNode): number {
  if (!before.position || !after.position) return 0;
  return Math.max(0, after.position.start.line - before.position.end.line - 1);
}

/** Returns a block as tall as `count` lines of text. */
function blankLines(count: number, className: string): MarkdownNode {
  return {
    type: "blankLines",
    data: { hName: "div", hProperties: { className: [className] } },
    children: Array.from({ length: count }, () => ({ type: "break" })),
  };
}

/** Returns a text as its lines, with a line break between each and the next. */
function splitLines(text: MarkdownNode): MarkdownNode[] {
  return (text.value ?? "")
    .split(/\r?\n/)
    .flatMap((line, i) => (i === 0 ? [{ ...text, value: line }] : [{ type: "break" }, { type: "text", value: line }]));
}

function keepIn(node: MarkdownNode, className: string) {
  if (!node.children) return;
  const kept: MarkdownNode[] = [];
  node.children.forEach((child, i) => {
    const next = node.children?.[i + 1];
    const blank = next && blockHolders.has(node.type) ? blankLinesBetween(child, next) : 0;
    if (child.type === "text") {
      kept.push(...splitLines(child));
      return;
    }
    keepIn(child, className);
    kept.push(child);
    if (blank === 0) return;
    // A list holds nothing but its items: the blank lines after an item go at the item's end.
    if (node.type === "list") child.children?.push(blankLines(blank, className));
    else kept.push(blankLines(blank, className));
  });
  node.children = kept;
}

/** A remark plugin; `className` is given to the blocks standing for blank lines. */
export function keepLineReturns({ className }: { className: string }) {
  return (tree: MarkdownNode) => keepIn(tree, className);
}
