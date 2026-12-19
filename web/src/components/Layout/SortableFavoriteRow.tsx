/** A favourite in the sidebar's reorder mode: its tile and name, inert, and the grip handle that moves it. */

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Bdb } from "../../api/bdbs";
import { bdbTileText } from "../../utils/bdbTile";
import { BdbTile } from "../BdbTile";
import { GripVertical } from "../icons";
import styles from "./Sidebar.module.css";

export function SortableFavoriteRow({ bdb }: { bdb: Bdb }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: bdb.id });

  // Pinned to the vertical axis, so a dragged row can't widen the sidebar's scroll area.
  const style = {
    transform: CSS.Transform.toString(transform && { ...transform, x: 0 }),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      className={[styles.sortableRow, isDragging ? styles.sortableRowDragging : ""].join(" ")}
      style={style}
    >
      <BdbTile id={bdb.id} name={bdb.name} size={18} />
      <span className={styles.navItemName}>{bdbTileText(bdb.name).label}</span>
      {/* The handle is the activator, so keyboard sorting and the aria attributes belong on it rather than on the row. */}
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={styles.dragHandle}
        aria-label={`Move ${bdb.name}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={16} aria-hidden="true" focusable="false" />
      </button>
    </div>
  );
}
