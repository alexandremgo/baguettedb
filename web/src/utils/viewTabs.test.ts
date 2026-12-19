import { describe, expect, it } from "vitest";
import { splitTabs } from "./viewTabs";

const views = ["Orders", "Breads", "Suppliers", "Ovens"];

describe("splitTabs", () => {
  it("shows every view as a tab when they fit", () => {
    expect(splitTabs(views, "Orders", 4)).toEqual({ tabs: views, overflow: [] });
  });

  it("leaves the views past the last tab for the menu", () => {
    expect(splitTabs(views, "Breads", 2)).toEqual({ tabs: ["Orders", "Breads"], overflow: ["Suppliers", "Ovens"] });
  });

  it("gives the last tab to a selected view that comes after it", () => {
    expect(splitTabs(views, "Ovens", 2)).toEqual({ tabs: ["Orders", "Ovens"], overflow: ["Breads", "Suppliers"] });
  });

  it("takes no tab for a selection when there is none", () => {
    expect(splitTabs(views, null, 3)).toEqual({ tabs: ["Orders", "Breads", "Suppliers"], overflow: ["Ovens"] });
  });
});
