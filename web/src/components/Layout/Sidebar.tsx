/** Left sidebar: the account menu and the collapse button, Search and Home, the favourites (reordered by dragging
 *  their handles once the reorder toggle is on, with a mouse or a finger alike), a short
 *  list of every bdb by last visit that unfolds in place, then New bdb, the extension links, the install button and
 *  Settings at the bottom. On a phone it slides in over the page. */

import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useAuth } from "../../auth";
import { useBdbs } from "../../hooks/useBdbs";
import { useBdbReorder } from "../../hooks/useBdbReorder";
import { useReorderBdbs } from "../../hooks/useBdbMutations";
import { extPlugin } from "../../extPlugins";
import { byRecentVisit, favorites, orderWithFavoritesFirst } from "../../utils/bdbOrder";
import { ChevronsLeft, House, Plus, Search, Settings } from "../icons";
import { ReorderToggleIcon } from "../ReorderToggleIcon";
import { InstallButton } from "./InstallButton";
import { SidebarBdbRow } from "./SidebarBdbRow";
import { SortableFavoriteRow } from "./SortableFavoriteRow";
import { UserMenu } from "./UserMenu";
import styles from "./Sidebar.module.css";

/** How many bdbs "All bdbs" shows before Show all. */
const SHORT_LIST_LENGTH = 5;

interface SidebarProps {
  open: boolean;
  /** Out of the screen, as a drawer not open yet: nothing in it can be reached, by a screen reader either. */
  outOfReach: boolean;
  collapsed: boolean;
  onNavigate: () => void;
  onCollapse: () => void;
  onSearch: () => void;
}

export function Sidebar({ open, outOfReach, collapsed, onNavigate, onCollapse, onSearch }: SidebarProps) {
  const { data: bdbs = [] } = useBdbs();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const [reordering, setReordering] = useState(false);
  const { sensors } = useBdbReorder(bdbs);
  const reorderBdbs = useReorderBdbs();

  const starred = favorites(bdbs);
  const recent = byRecentVisit(bdbs, user?.id ?? "");
  const shown = showAll ? recent : recent.slice(0, SHORT_LIST_LENGTH);

  function handleFavoriteDrop({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = starred.map((b) => b.id);
    const moved = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    reorderBdbs.mutate(orderWithFavoritesFirst(bdbs, moved));
  }

  return (
    <aside
      className={[styles.sidebar, open ? styles.sidebarOpen : "", collapsed ? styles.collapsed : ""].join(" ")}
      aria-label="Main"
      inert={outOfReach}
    >
      <div className={styles.header}>
        <UserMenu />
        <button
          type="button"
          className={styles.collapseButton}
          onClick={onCollapse}
          aria-label="Collapse the sidebar (⌘\)"
          title="Collapse the sidebar (⌘\)"
        >
          <ChevronsLeft size={16} aria-hidden="true" />
        </button>
      </div>

      <nav className={styles.primaryNav} aria-label="Search and Home">
        <button type="button" className={styles.navItem} onClick={onSearch}>
          <Search size={16} aria-hidden="true" />
          <span className={styles.navItemName}>Search</span>
          <kbd className={styles.shortcut}>⌘K</kbd>
        </button>
        <NavLink
          to="/bdbs"
          end
          className={({ isActive }) => [styles.navItem, isActive ? styles.navItemActive : ""].join(" ")}
          onClick={onNavigate}
        >
          <House size={16} aria-hidden="true" />
          <span className={styles.navItemName}>Home</span>
        </NavLink>
      </nav>

      <div className={styles.navArea}>
        {starred.length > 0 && (
          <section aria-labelledby="sidebar-favourites">
            <div className={styles.sectionHeader}>
              <h2 id="sidebar-favourites" className={styles.sectionLabel}>
                Favourites
              </h2>
              {starred.length > 1 && (
                <button
                  type="button"
                  className={styles.reorderToggle}
                  onClick={() => setReordering((on) => !on)}
                  aria-label={reordering ? "Done reordering favourites" : "Reorder favourites"}
                  aria-pressed={reordering}
                  title={reordering ? "Done" : "Reorder"}
                >
                  <ReorderToggleIcon active={reordering} />
                </button>
              )}
            </div>
            {reordering ? (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleFavoriteDrop}>
                <SortableContext items={starred.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                  {starred.map((bdb) => (
                    <SortableFavoriteRow key={bdb.id} bdb={bdb} />
                  ))}
                </SortableContext>
              </DndContext>
            ) : (
              starred.map((bdb) => <SidebarBdbRow key={bdb.id} bdb={bdb} onNavigate={onNavigate} />)
            )}
          </section>
        )}

        {bdbs.length > 0 && (
          <section aria-labelledby="sidebar-all">
            <h2 id="sidebar-all" className={styles.sectionLabel}>
              <span>All bdbs</span>
              <span>{bdbs.length}</span>
            </h2>
            {shown.map((bdb) => (
              <SidebarBdbRow key={bdb.id} bdb={bdb} onNavigate={onNavigate} />
            ))}
            {recent.length > SHORT_LIST_LENGTH && (
              <button type="button" className={styles.showAll} onClick={() => setShowAll((s) => !s)}>
                {showAll ? "Show less" : "Show all"}
              </button>
            )}
          </section>
        )}
      </div>

      <div className={styles.footer}>
        <button
          type="button"
          className={styles.navItem}
          onClick={() => {
            navigate("/bdbs/new");
            onNavigate();
          }}
        >
          <Plus size={16} aria-hidden="true" />
          <span className={styles.navItemName}>New bdb</span>
        </button>
        {extPlugin.navItems.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              [styles.navItem, Icon ? "" : styles.navItemNoIcon, isActive ? styles.navItemActive : ""].join(" ")
            }
            onClick={onNavigate}
          >
            {Icon && <Icon size={16} aria-hidden="true" />}
            <span className={styles.navItemName}>{label}</span>
          </NavLink>
        ))}
        {extPlugin.navItems.length > 0 && <InstallButton className={styles.navItem} onSelect={onNavigate} />}
        <NavLink
          to="/settings"
          className={({ isActive }) => [styles.navItem, isActive ? styles.navItemActive : ""].join(" ")}
          onClick={onNavigate}
        >
          <Settings size={16} aria-hidden="true" />
          <span className={styles.navItemName}>Settings</span>
        </NavLink>
      </div>
    </aside>
  );
}
