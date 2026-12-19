import { describe, expect, it } from "vitest";
import type { Bdb } from "../api/bdbs";
import { byRecentVisit, favorites, orderWithFavoritesFirst } from "./bdbOrder";

const me = "user-me";

/** Builds a bdb named name that me joined at joined, with an optional last visit and star. */
function bdb(name: string, joined: string, visited?: string, starred?: string): Bdb {
  return {
    id: name,
    name,
    description: "",
    members: [
      { user_id: "someone-else", role: "owner", created_at: "2020-01-01T00:00:00Z", updated_at: "" },
      { user_id: me, role: "editor", created_at: joined, updated_at: "" },
    ],
    created_at: "2020-01-01T00:00:00Z",
    updated_at: "",
    my_last_visited_at: visited,
    my_favorited_at: starred,
  };
}

describe("byRecentVisit", () => {
  it("puts the most recent visits first, then the never-visited ones by newest membership", () => {
    const list = [
      bdb("Bread log", "2026-11-01T00:00:00Z"),
      bdb("Recipes", "2026-10-01T00:00:00Z", "2026-12-10T08:00:00Z"),
      bdb("Market days", "2026-12-12T00:00:00Z"),
      bdb("Bakery board", "2026-09-01T00:00:00Z", "2026-12-15T08:00:00Z"),
    ];
    expect(byRecentVisit(list, me).map((b) => b.name)).toEqual([
      "Bakery board",
      "Recipes",
      "Market days",
      "Bread log",
    ]);
    expect(list.map((b) => b.name)[0]).toBe("Bread log");
  });
});

describe("favorites", () => {
  it("keeps only the starred bdbs, in their given order", () => {
    const list = [
      bdb("Recipes", "", undefined, "2026-12-01T00:00:00Z"),
      bdb("Bread log", ""),
      bdb("Market days", "", undefined, "2026-12-05T00:00:00Z"),
    ];
    expect(favorites(list).map((b) => b.name)).toEqual(["Recipes", "Market days"]);
  });
});

describe("orderWithFavoritesFirst", () => {
  it("puts the favourites first in their new order, then the rest as they were", () => {
    const list = [bdb("A", ""), bdb("B", ""), bdb("C", ""), bdb("D", "")];
    expect(orderWithFavoritesFirst(list, ["C", "A"])).toEqual(["C", "A", "B", "D"]);
  });
});
