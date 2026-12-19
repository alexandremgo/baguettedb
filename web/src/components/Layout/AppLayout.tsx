/** App shell: the sidebar, which collapses on a computer and slides in on a phone, the ⌘K quick switcher, and the
 *  page with its footer. On a phone, a bdb's page draws its own row at the top in place of the top bar. */

import { useCallback, useEffect, useState } from "react";
import { Link, Outlet, useMatch } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { QuickSwitcher } from "./QuickSwitcher";
import { extPlugin } from "../../extPlugins";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import styles from "./AppLayout.module.css";

const COLLAPSED_KEY = "sidebarCollapsed";

export function AppLayout() {
  const phone = useMediaQuery("(max-width: 768px)");
  const bdbMatch = useMatch("/bdbs/:id");
  const onBdb = bdbMatch !== null && bdbMatch.params.id !== "new";
  // On a phone the sidebar is a drawer, closed until the menu button opens it; on a computer it stays out unless the
  // user collapsed it, which is remembered.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === "true");
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const setCollapsedAndRemember = useCallback((value: boolean) => {
    setCollapsed(value);
    localStorage.setItem(COLLAPSED_KEY, String(value));
  }, []);

  const toggleSidebar = useCallback(() => {
    if (phone) setDrawerOpen((o) => !o);
    else setCollapsedAndRemember(!collapsed);
  }, [phone, collapsed, setCollapsedAndRemember]);

  // ⌘K (Ctrl+K) opens the quick switcher; ⌘\ (Ctrl+\) shows or hides the sidebar. The backslash is matched by the
  // character typed as well as by the key, and with ⌥ or ⇧ held, since some layouts (French on a Mac: ⌥⇧/) need them.
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === "k" && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setSwitcherOpen(true);
      } else if (e.key === "\\" || e.code === "Backslash") {
        e.preventDefault();
        toggleSidebar();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSidebar]);

  const closeDrawer = () => setDrawerOpen(false);

  return (
    <div className={styles.layout}>
      {drawerOpen && <div className={styles.overlay} onClick={closeDrawer} />}
      <Sidebar
        open={drawerOpen}
        outOfReach={phone && !drawerOpen}
        collapsed={collapsed}
        onNavigate={closeDrawer}
        onCollapse={toggleSidebar}
        onSearch={() => {
          closeDrawer();
          setSwitcherOpen(true);
        }}
      />
      <div className={styles.main}>
        {!(phone && onBdb) && <TopBar showMenuButton={phone || collapsed} onMenuClick={toggleSidebar} />}
        <div className={styles.content}>
          <Outlet />
        </div>
        <footer className={styles.footer}>
          <span>© {new Date().getFullYear()} BaguetteDB. All rights reserved.</span>
          <Link to="/licenses" className={styles.footerLink}>Licenses</Link>
          {extPlugin.footerLinks?.map((link, i) => (
            <Link key={`footer-${i}`} to={link.to} className={styles.footerLink}>
              {link.label}
            </Link>
          ))}
        </footer>
      </div>
      <QuickSwitcher open={switcherOpen} onClose={() => setSwitcherOpen(false)} />
    </div>
  );
}
