/** Account menu at the top of the sidebar: the baguette mark and the user's name open a dropdown headed by their
 *  email, with the extension items, Admin for admins, Settings, the light or dark theme, and Sign out. */

import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../auth";
import { extPlugin, type ExtUserMenuItem } from "../../extPlugins";
import { useTheme } from "../../hooks/useTheme";
import { BaguetteLogo } from "../BaguetteLogo";
import { ChevronDown, LogOut, Moon, Settings, ShieldCheck, Sun, type LucideIcon } from "../icons";
import styles from "./UserMenu.module.css";

/** A menu entry: an extension's, or a built-in one, which also carries an icon. */
type MenuEntry = ExtUserMenuItem & { icon?: LucideIcon };

export function UserMenu() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Closes the menu when clicking outside.
  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  if (!user) return null;

  const isAdmin = user.roles?.includes("admin") ?? false;

  // Built-in items live at the bottom; plugin items are prepended.
  const builtInItems: MenuEntry[] = [
    ...(isAdmin ? [{ type: "link" as const, to: "/admin", label: "Admin", icon: ShieldCheck }] : []),
    { type: "link", to: "/settings", label: "Settings", icon: Settings },
    {
      type: "action",
      label: theme === "light" ? "Dark mode" : "Light mode",
      onClick: toggleTheme,
      icon: theme === "light" ? Moon : Sun,
    },
    { type: "separator" },
    { type: "action", label: "Sign out", onClick: logout, variant: "danger", icon: LogOut },
  ];

  const items: MenuEntry[] = [...extPlugin.userMenuItems, ...builtInItems];

  const fullName =
    user.first_name || user.last_name
      ? `${user.first_name} ${user.last_name}`.trim()
      : user.email;
  const shortName = user.first_name || user.email.split("@")[0];

  return (
    <div className={styles.container} ref={containerRef}>
      <button
        className={styles.trigger}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu, ${fullName}`}
      >
        <BaguetteLogo size={20} className={styles.logo} />
        <span className={styles.name}>{shortName}</span>
        <ChevronDown size={12} aria-hidden="true" className={styles.chevron} />
      </button>

      {open && (
        <div className={styles.menu} role="menu">
          <div className={styles.identity}>{user.email}</div>
          <div className={styles.separator} role="separator" />
          {items.map((item, i) => (
            <UserMenuEntry key={i} item={item} onNavigate={() => setOpen(false)} />
          ))}
        </div>
      )}
    </div>
  );
}

interface UserMenuEntryProps {
  item: MenuEntry;
  onNavigate: () => void;
}

function UserMenuEntry({ item, onNavigate }: UserMenuEntryProps) {
  switch (item.type) {
    case "header":
      return <div className={styles.header}>{item.render()}</div>;
    case "separator":
      return <div className={styles.separator} role="separator" />;
    case "link":
      return (
        <NavLink
          to={item.to}
          className={styles.item}
          role="menuitem"
          onClick={onNavigate}
        >
          <EntryIcon icon={item.icon} />
          {item.label}
        </NavLink>
      );
    case "action": {
      const variantClass = item.variant === "danger" ? styles.danger : "";
      return (
        <button
          type="button"
          className={[styles.item, variantClass].join(" ")}
          role="menuitem"
          onClick={() => {
            item.onClick();
            onNavigate();
          }}
        >
          <EntryIcon icon={item.icon} />
          {item.label}
        </button>
      );
    }
  }
}

/** Draws an entry's icon, or keeps its room empty for an extension's entry, so every label starts at the same place. */
function EntryIcon({ icon: Icon }: { icon?: LucideIcon }) {
  return Icon ? <Icon size={16} aria-hidden="true" className={styles.itemIcon} /> : <span className={styles.itemIcon} />;
}
