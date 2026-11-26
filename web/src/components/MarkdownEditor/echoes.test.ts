import { describe, expect, it } from "vitest";
import { isEcho, noteEmitted } from "./echoes";

/** A list of the texts handed up, in order. */
function emitted(...texts: string[]): string[] {
  const pending: string[] = [];
  for (const text of texts) noteEmitted(pending, text);
  return pending;
}

describe("isEcho", () => {
  it("recognizes the text just handed up", () => {
    const pending = emitted("rye");
    expect(isEcho(pending, "rye")).toBe(true);
    expect(pending).toEqual([]);
  });

  it("recognizes a text one edit behind, and still expects the latest one", () => {
    const pending = emitted("rye", "rye f");
    expect(isEcho(pending, "rye")).toBe(true);
    expect(isEcho(pending, "rye f")).toBe(true);
  });

  it("forgets the texts a skipped render never hands back", () => {
    const pending = emitted("rye", "rye f", "rye fl");
    expect(isEcho(pending, "rye fl")).toBe(true);
    expect(pending).toEqual([]);
  });

  it("treats a text never handed up as set from outside", () => {
    const pending = emitted("rye", "rye f");
    expect(isEcho(pending, "a restored draft")).toBe(false);
    expect(pending).toEqual([]);
  });

  it("treats a text as set from outside once its echo has been taken", () => {
    const pending = emitted("rye");
    isEcho(pending, "rye");
    expect(isEcho(pending, "rye")).toBe(false);
  });

  it("keeps a bounded list when nothing ever comes back", () => {
    const pending = emitted(...Array.from({ length: 80 }, (_, i) => `loaf ${i}`));
    expect(pending.length).toBe(50);
    expect(isEcho(pending, "loaf 79")).toBe(true);
  });
});
