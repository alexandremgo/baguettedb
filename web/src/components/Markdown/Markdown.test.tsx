import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

/** Renders a text and returns its HTML on one line, each blank-lines block written as [n] for its n lines. */
function render(text: string): string {
  return renderToStaticMarkup(<Markdown text={text} />)
    .replace(
      /<div class="[^"]*blankLines[^"]*">(.*?)<\/div>/gs,
      (_, lines: string) => `[${lines.match(/<br/g)?.length}]`,
    )
    .replace(/\n/g, "")
    .replace(/^<div class="[^"]*">|<\/div>$/g, "");
}

describe("Markdown line returns", () => {
  it("starts each typed line on a line of its own", () => {
    expect(render("Feed the starter\nWeigh the flour")).toBe("<p>Feed the starter<br/>Weigh the flour</p>");
  });

  it("shows every blank line between two blocks", () => {
    expect(render("# Rye\n\nMix\n\n\n\nBake")).toBe("<h1>Rye</h1>[1]<p>Mix</p>[3]<p>Bake</p>");
  });

  it("adds nothing between blocks typed on lines that follow each other", () => {
    expect(render("# Rye\n- flour\n- water")).toBe("<h1>Rye</h1><ul><li>flour</li><li>water</li></ul>");
  });

  it("keeps the blank lines between list items inside the list", () => {
    expect(render("- flour\n\n- water")).toBe("<ul><li><p>flour</p>[1]</li><li><p>water</p></li></ul>");
  });

  it("keeps the line returns inside a quote and around bold text", () => {
    expect(render("> Mix\n> **well**\n> then rest")).toBe(
      "<blockquote><p>Mix<br/><strong>well</strong><br/>then rest</p></blockquote>",
    );
  });

  it("leaves code blocks and tables as they are", () => {
    expect(render("```\na\n\n\nb\n```")).toBe("<pre><code>ab</code></pre>");
    expect(render("| Loaf |\n| --- |\n| Rye |")).toContain("<td>Rye</td>");
  });

  it("ignores the blank lines before and after the text", () => {
    expect(render("\n\nRye\n\n\n")).toBe("<p>Rye</p>");
  });
});
