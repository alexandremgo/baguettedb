/** The buttons of a form shown in a side panel, in a bar along the panel's top that stays put while the form scrolls.
 *  It goes straight in the panel's body, beside the form; a submit button names its form through `form`. */

import type { ReactNode } from "react";
import styles from "./Dialog.module.css";

export function PanelBar({ children, start }: { children: ReactNode; start?: ReactNode }) {
  return (
    <div className={styles.panelBar}>
      {start && <span className={styles.panelBarStart}>{start}</span>}
      {children}
    </div>
  );
}
