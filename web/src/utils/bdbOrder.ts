/** Orders for the sidebar's bdb lists, worked out from what the bdb list already returns. */

import type { Bdb } from "../api/bdbs";

/** Returns when userID joined bdb, from their own member entry: an empty string when it isn't listed. */
function joinedAt(bdb: Bdb, userID: string): string {
  return bdb.members.find((m) => m.user_id === userID)?.created_at ?? "";
}

/**
 * Returns bdbs with the ones userID opened most recently first, followed by those they never opened, newest
 * membership first. bdbs itself is left as it is.
 */
export function byRecentVisit(bdbs: Bdb[], userID: string): Bdb[] {
  const visited = bdbs
    .filter((b) => b.my_last_visited_at)
    .sort((a, b) => Date.parse(b.my_last_visited_at!) - Date.parse(a.my_last_visited_at!));
  const neverVisited = bdbs
    .filter((b) => !b.my_last_visited_at)
    .sort((a, b) => Date.parse(joinedAt(b, userID) || "0") - Date.parse(joinedAt(a, userID) || "0"));
  return [...visited, ...neverVisited];
}

/** Returns the bdbs userID starred, keeping their order in bdbs (the order they arranged them in). */
export function favorites(bdbs: Bdb[]): Bdb[] {
  return bdbs.filter((b) => b.my_favorited_at);
}

/**
 * Returns the ids of every bdb in bdbs, the favourites first in the order given by favoriteIDs, then the others in
 * their current order: the full arrangement a reorder of the favourites saves, since the server takes the whole list.
 */
export function orderWithFavoritesFirst(bdbs: Bdb[], favoriteIDs: string[]): string[] {
  const starred = new Set(favoriteIDs);
  return [...favoriteIDs, ...bdbs.filter((b) => !starred.has(b.id)).map((b) => b.id)];
}
