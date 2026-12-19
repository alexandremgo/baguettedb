/** BdbTile draws a bdb's square tile: its leading emoji or two initials, on one of the tile colours picked from its
 *  id. */

import { bdbTileColor, bdbTileText } from "../../utils/bdbTile";
import styles from "./BdbTile.module.css";

interface BdbTileProps {
  id: string;
  name: string;
  /** Side of the tile in px; the text scales with it. */
  size?: number;
  className?: string;
}

export function BdbTile({ id, name, size = 18, className }: BdbTileProps) {
  const { text } = bdbTileText(name);
  return (
    <span
      className={[styles.tile, styles[`color${bdbTileColor(id)}`], className ?? ""].filter(Boolean).join(" ")}
      style={{ width: size, height: size, fontSize: Math.round(size * (text.length > 1 ? 0.5 : 0.6)) }}
      aria-hidden="true"
    >
      {text}
    </span>
  );
}
