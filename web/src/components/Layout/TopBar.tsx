/** Top bar holding the button that brings the sidebar back: shown on a phone, where the sidebar is a drawer, and on a
 *  computer once the sidebar is collapsed. Renders nothing otherwise. */

import { MenuIcon } from "../icons";
import styles from "./TopBar.module.css";

interface TopBarProps {
  showMenuButton: boolean;
  onMenuClick: () => void;
}

export function TopBar({ showMenuButton, onMenuClick }: TopBarProps) {
  if (!showMenuButton) return null;
  return (
    <header className={styles.topBar}>
      <button
        type="button"
        className={styles.menuButton}
        onClick={onMenuClick}
        aria-label="Show the sidebar (⌘\)"
        title="Show the sidebar (⌘\)"
      >
        <MenuIcon size={20} aria-hidden="true" />
      </button>
    </header>
  );
}
