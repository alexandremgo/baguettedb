import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllDrafts, clearDraft, readDraft, writeDraft } from "./drafts";

/** A localStorage holding its entries in a map, standing in for the browser's. */
function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
    clear: () => entries.clear(),
  };
}

describe("drafts", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gives back what was written, and nothing once cleared", () => {
    writeDraft("recipe:1", { body: "Feed the starter." });
    expect(readDraft("recipe:1")).toEqual({ body: "Feed the starter." });
    clearDraft("recipe:1");
    expect(readDraft("recipe:1")).toBeNull();
  });

  it("clears every draft and leaves the storage's other entries alone", () => {
    writeDraft("recipe:1", "a");
    writeDraft("recipe:2", "b");
    localStorage.setItem("theme", "dark");
    clearAllDrafts();
    expect(readDraft("recipe:1")).toBeNull();
    expect(readDraft("recipe:2")).toBeNull();
    expect(localStorage.getItem("theme")).toBe("dark");
  });

  it("reads no draft from an entry that is not JSON", () => {
    localStorage.setItem("bdb-draft:recipe:1", "{half");
    expect(readDraft("recipe:1")).toBeNull();
  });

  it("works without a draft when storage refuses every access", () => {
    vi.stubGlobal("localStorage", {
      get length(): number {
        throw new Error("blocked");
      },
      key: () => null,
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
      clear: () => undefined,
    } satisfies Storage);
    expect(() => writeDraft("recipe:1", "a")).not.toThrow();
    expect(readDraft("recipe:1")).toBeNull();
    expect(() => clearDraft("recipe:1")).not.toThrow();
    expect(() => clearAllDrafts()).not.toThrow();
  });
});
