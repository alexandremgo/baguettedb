/** A yes or a no shown as a mark, for a value that is one or the other. */

import { Check, X } from "../icons";
import styles from "./YesNoMark.module.css";

export function YesNoMark({ yes }: { yes: boolean }) {
  return yes ? (
    <Check size={16} className={styles.yes} role="img" aria-label="Yes" />
  ) : (
    <X size={16} className={styles.no} role="img" aria-label="No" />
  );
}
