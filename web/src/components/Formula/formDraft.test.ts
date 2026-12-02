import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormulaParam } from "../../api/formulas";
import { writeDraft } from "../../utils/drafts";
import { longTextOf, openFormDraft, rebaseFormDraft } from "./formDraft";
import { isLongTextParam, isMarkdownParam } from "./params";

function param(name: string, extra: Partial<FormulaParam> = {}): FormulaParam {
  return { name, type: "text", source: "prompt", ...extra };
}

describe("long-text params", () => {
  it("tells markdown from plain long text, and both from a one-line field", () => {
    const body = param("body", { multiline: true, format: "markdown" });
    const list = param("list", { multiline: true });
    const title = param("title");
    expect([body, list, title].map(isMarkdownParam)).toEqual([true, false, false]);
    expect([body, list, title].map(isLongTextParam)).toEqual([true, true, false]);
  });

  it("counts a markdown param as long text without the multiline flag", () => {
    expect(isLongTextParam(param("body", { format: "markdown" }))).toBe(true);
  });
});

describe("form drafts", () => {
  const seeded = { title: { raw: "Rye loaf" }, body: { raw: "Feed the starter." } };

  beforeEach(() => {
    const entries = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return entries.size;
      },
      key: (index: number) => [...entries.keys()][index] ?? null,
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => void entries.set(key, value),
      removeItem: (key: string) => void entries.delete(key),
      clear: () => entries.clear(),
    } satisfies Storage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts from the seeded values when nothing was left", () => {
    const { draft, initial } = openFormDraft("recipe:1", seeded);
    expect(initial).toEqual(seeded);
    expect(draft.restored).toBe(false);
    expect(draft.stale).toBe(false);
  });

  it("starts from a draft written against the same values, and does not call it stale", () => {
    const mine = { ...seeded, body: { raw: "Feed the starter twice." } };
    writeDraft("recipe:1", { baseline: JSON.stringify(seeded), fields: mine });
    const { draft, initial } = openFormDraft("recipe:1", seeded);
    expect(initial).toEqual(mine);
    expect(draft.restored).toBe(true);
    expect(draft.stale).toBe(false);
  });

  it("calls a draft stale when the seeded values changed since it was written", () => {
    const mine = { ...seeded, body: { raw: "Feed the starter twice." } };
    writeDraft("recipe:1", { baseline: JSON.stringify(seeded), fields: mine });
    const changed = { ...seeded, title: { raw: "Dark rye loaf" } };
    const { draft, initial } = openFormDraft("recipe:1", changed);
    expect(initial).toEqual(mine);
    expect(draft.stale).toBe(true);
  });

  it("counts new values as unchanged once rebased on them", () => {
    const { draft } = openFormDraft("recipe:1", seeded);
    const current = { ...seeded, body: { raw: "Bake at 240C." } };
    const rebased = rebaseFormDraft({ ...draft, restored: true, stale: true }, current);
    expect(rebased.baseline).toBe(JSON.stringify(current));
    expect(rebased.restored || rebased.stale).toBe(false);
  });

  it("gathers the long text of a form, one field after the other, without the one-line fields", () => {
    const params = [param("title"), param("body", { format: "markdown" }), param("notes", { multiline: true })];
    const fields = { title: { raw: "Rye loaf" }, body: { raw: "Feed the starter." }, notes: { raw: "  " } };
    expect(longTextOf(params, fields)).toBe("Feed the starter.");
    expect(longTextOf(params, { ...fields, notes: { raw: "Cool on a rack." } })).toBe(
      "Feed the starter.\n\nCool on a rack.",
    );
  });
});
