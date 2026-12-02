/** A line above a form about its draft (restored, out of date, set aside), with the buttons that answer it. */

import type { ReactNode } from "react";
import styles from "./DraftNotice.module.css";

interface DraftNoticeProps {
  children: ReactNode;
  actions: ReactNode;
}

export function DraftNotice({ children, actions }: DraftNoticeProps) {
  return (
    <div className={styles.notice} role="status">
      <span>{children}</span>
      <span className={styles.actions}>{actions}</span>
    </div>
  );
}
