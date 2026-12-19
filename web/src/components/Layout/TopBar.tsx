/** Top bar shown when the sidebar is out of view: on a phone, where the sidebar is a drawer, and on a computer once
 *  it is collapsed. It holds the button that brings the sidebar back and the BaguetteDB logo, a link to Home. Renders
 *  nothing otherwise. */

import { Link } from "react-router-dom";
import { BaguetteLogo } from "../BaguetteLogo";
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
      <Link to="/bdbs" className={styles.logo} aria-label="BaguetteDB, Home">
        <BaguetteLogo size={20} wordmark />
      </Link>
    </header>
  );
}
