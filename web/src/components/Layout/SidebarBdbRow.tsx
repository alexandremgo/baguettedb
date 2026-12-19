/** A bdb in the sidebar: its tile and name link to it, and a star adds or removes it from the favourites. A bdb
 *  someone else owns shows a small people icon, with its owner and your role on hover. */

import { NavLink } from "react-router-dom";
import type { Bdb } from "../../api/bdbs";
import { useSetFavorite } from "../../hooks/useBdbMutations";
import { bdbTileText } from "../../utils/bdbTile";
import { bdbOwnerAttribution, bdbTitle } from "../../utils/bdbDisplay";
import { BdbTile } from "../BdbTile";
import { Star, Users } from "../icons";
import styles from "./Sidebar.module.css";

interface SidebarBdbRowProps {
  bdb: Bdb;
  onNavigate: () => void;
}

export function SidebarBdbRow({ bdb, onNavigate }: SidebarBdbRowProps) {
  const setFavorite = useSetFavorite();
  const starred = Boolean(bdb.my_favorited_at);
  const { label } = bdbTileText(bdb.name);
  const owner = bdbOwnerAttribution(bdb);
  const shared = bdb.my_role !== undefined && bdb.my_role !== "owner";
  const sharedNote = `Shared with you${owner ? ` by ${owner}` : ""}, as ${bdb.my_role}`;

  return (
    <div className={styles.bdbRow}>
      <NavLink
        to={`/bdbs/${bdb.id}`}
        end
        className={({ isActive }) => [styles.navItem, styles.bdbLink, isActive ? styles.navItemActive : ""].join(" ")}
        onClick={onNavigate}
        title={bdbTitle(bdb)}
      >
        <BdbTile id={bdb.id} name={bdb.name} size={18} />
        <span className={styles.navItemName}>{label}</span>
        {shared && (
          <span className={styles.sharedMark} role="img" aria-label={sharedNote} title={sharedNote}>
            <Users size={13} aria-hidden="true" />
          </span>
        )}
      </NavLink>
      <button
        type="button"
        className={[styles.rowButton, starred ? styles.rowButtonOn : ""].join(" ")}
        onClick={() => setFavorite.mutate({ id: bdb.id, favorite: !starred })}
        aria-label={starred ? `Remove ${bdb.name} from favourites` : `Add ${bdb.name} to favourites`}
        aria-pressed={starred}
        title={starred ? "Remove from favourites" : "Add to favourites"}
      >
        <Star size={14} aria-hidden="true" fill={starred ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
