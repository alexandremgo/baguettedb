/** What a bdb's tile shows, worked out from its name and id: nothing about it is stored. */

/** How many tile colours there are, numbered from 1; each has a `--color-tile-N-bg` and `--color-tile-N-text` token. */
export const TILE_COLOR_COUNT = 6;

const pictographic = /\p{Extended_Pictographic}/u;
const letterOrDigit = /[\p{L}\p{N}]/u;

export interface BdbTileText {
  /** The text drawn on the tile: a leading emoji, or up to two initials in capitals. */
  text: string;
  /** The name to show beside the tile: without its leading emoji when the tile shows it, the name as typed otherwise. */
  label: string;
}

/** Returns the first grapheme of text, so an emoji made of several code points stays whole. */
function firstGrapheme(text: string): string {
  const segment = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)[Symbol.iterator]().next();
  return segment.done ? "" : segment.value.segment;
}

/**
 * Returns the tile text of a bdb named name. A name starting with an emoji shows that emoji, and the rest of the name
 * as the label. Otherwise the tile shows the first letter or digit of each of the first two words that hold one, in
 * capitals ("Shopping & pantry" → "SP", "#bakery ideas" → "BI", "Recipes" → "R"); a name with no letter or digit at
 * all shows its first character.
 */
export function bdbTileText(name: string): BdbTileText {
  const trimmed = name.trim();
  const first = firstGrapheme(trimmed);
  if (pictographic.test(first)) {
    return { text: first, label: trimmed.slice(first.length).trim() || trimmed };
  }

  const initials = trimmed
    .split(/\s+/)
    .map((word) => word.match(letterOrDigit)?.[0])
    .filter((initial): initial is string => initial !== undefined)
    .slice(0, 2)
    .join("")
    .toLocaleUpperCase();
  return { text: initials || first || "?", label: trimmed };
}

/** Returns the tile colour of the bdb with id, from 1 to TILE_COLOR_COUNT: the same id always gets the same colour. */
export function bdbTileColor(id: string): number {
  // FNV-1a: a short, well-spread hash, so similar ids still land on different colours.
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) % TILE_COLOR_COUNT) + 1;
}
