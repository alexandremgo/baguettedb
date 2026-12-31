/** Asks before an undo, a redo or a revert that loses rows for good. */

import type { DataLoss } from "../../api/databases";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { lossSentence } from "../../utils/dataLoss";
import styles from "./DataLossDialog.module.css";

interface DataLossDialogProps {
  /** What would be lost. The dialog is open while there is something. */
  losses: DataLoss[] | null;
  /** The label of the button that goes ahead, such as "Undo anyway". */
  confirmLabel: string;
  loading: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function DataLossDialog({ losses, confirmLabel, loading, onConfirm, onClose }: DataLossDialogProps) {
  return (
    <Dialog open={losses !== null} onClose={onClose} title="Some data would be lost">
      <div className={styles.body}>
        {(losses ?? []).map((loss) => (
          <p key={`${loss.table_name}.${loss.column ?? ""}`} className={styles.warning}>
            {lossSentence(loss)}
          </p>
        ))}
        <p className={styles.warning}>To keep a copy, cancel and export the bdb first, from its menu.</p>
        <div className={styles.actions}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
