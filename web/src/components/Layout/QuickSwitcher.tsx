/** The ⌘K quick switcher: type part of a bdb's name, pick it with the arrow keys or the mouse, and Enter opens it.
 *  A bdb someone else shares with you shows the people icon and your role in it beside the name, as in the sidebar. */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth";
import { useBdbs } from "../../hooks/useBdbs";
import { badgedRole } from "../../utils/bdbDisplay";
import { byRecentVisit } from "../../utils/bdbOrder";
import { bdbTileText } from "../../utils/bdbTile";
import { BdbTile } from "../BdbTile";
import { Users } from "../icons";
import { Dialog } from "../Dialog";
import styles from "./QuickSwitcher.module.css";

interface QuickSwitcherProps {
  open: boolean;
  onClose: () => void;
}

/** Lowercases text and strips its accents, so "ete" finds "Été". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
}

export function QuickSwitcher({ open, onClose }: QuickSwitcherProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Go to a bdb" className={styles.dialog}>
      {/* Mounted only while open, so each opening starts from an empty query. */}
      {open && <QuickSwitcherBody onClose={onClose} />}
    </Dialog>
  );
}

function QuickSwitcherBody({ onClose }: { onClose: () => void }) {
  const { data: bdbs = [] } = useBdbs();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // The dialog moves focus to its first button when it opens, after this mounts: take it back on the next frame.
  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const matches = useMemo(() => {
    const ordered = byRecentVisit(bdbs, user?.id ?? "");
    const wanted = fold(query.trim());
    return (wanted ? ordered.filter((b) => fold(b.name).includes(wanted)) : ordered).slice(0, 8);
  }, [bdbs, user?.id, query]);

  function go(id: string) {
    onClose();
    navigate(`/bdbs/${id}`);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setPicked((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setPicked((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && matches[picked]) {
      e.preventDefault();
      go(matches[picked].id);
    }
  }

  return (
    <div className={styles.body}>
      <input
        ref={inputRef}
        className={styles.input}
        placeholder="Type part of a name"
        aria-label="bdb name"
        role="combobox"
        aria-expanded="true"
        aria-controls="quick-switcher-results"
        aria-activedescendant={matches[picked] ? `quick-switcher-${matches[picked].id}` : undefined}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPicked(0);
        }}
        onKeyDown={handleKeyDown}
      />
      <ul id="quick-switcher-results" role="listbox" aria-label="Matching bdbs" className={styles.results}>
        {matches.map((bdb, i) => (
          <li
            key={bdb.id}
            id={`quick-switcher-${bdb.id}`}
            role="option"
            aria-selected={i === picked}
            className={[styles.result, i === picked ? styles.resultPicked : ""].join(" ")}
            onMouseEnter={() => setPicked(i)}
            onClick={() => go(bdb.id)}
          >
            <BdbTile id={bdb.id} name={bdb.name} size={20} />
            <span className={styles.resultName}>{bdbTileText(bdb.name).label}</span>
            {badgedRole(bdb.my_role) && (
              <span className={styles.resultRole}>
                <Users size={13} aria-hidden="true" />
                {bdb.my_role}
              </span>
            )}
          </li>
        ))}
        {matches.length === 0 && <li className={styles.empty}>No bdb has that in its name.</li>}
      </ul>
    </div>
  );
}
