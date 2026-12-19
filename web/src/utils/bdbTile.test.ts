import { describe, expect, it } from "vitest";
import { bdbTileColor, bdbTileText, TILE_COLOR_COUNT } from "./bdbTile";

describe("bdbTileText", () => {
  it.each([
    ["Shopping & pantry", "SP", "Shopping & pantry"],
    ["AI Memory", "AM", "AI Memory"],
    ["Recipes", "R", "Recipes"],
    ["#bakery ideas", "BI", "#bakery ideas"],
    ["2027 goals", "2G", "2027 goals"],
    ["été en boulangerie", "ÉE", "été en boulangerie"],
    ["  Bakery   board  ", "BB", "Bakery   board"],
    ["🥖 Bread log", "🥖", "Bread log"],
    ["👩‍🍳 Kitchen rota", "👩‍🍳", "Kitchen rota"],
    ["🥖", "🥖", "🥖"],
    ["&&", "&", "&&"],
    ["", "?", ""],
  ])("shows %j as %j, labelled %j", (name, text, label) => {
    expect(bdbTileText(name)).toEqual({ text, label });
  });
});

describe("bdbTileColor", () => {
  it("gives the same id the same colour every time", () => {
    const id = "7884a172-19f3-447d-860c-b05fbd55b313";
    expect(bdbTileColor(id)).toBe(bdbTileColor(id));
  });

  it("stays within the palette and uses more than one colour", () => {
    const colors = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const color = bdbTileColor(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
      expect(color).toBeGreaterThanOrEqual(1);
      expect(color).toBeLessThanOrEqual(TILE_COLOR_COUNT);
      colors.add(color);
    }
    expect(colors.size).toBeGreaterThan(3);
  });
});
