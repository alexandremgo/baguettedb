/**
 * The editor's toolbar: its commands as buttons, in a strip that is part of the editor's frame, above its text. On
 * a phone they stand in for the keys its keyboard lacks. A press on a button leaves the focus in the text, and so a
 * phone's keyboard where it was.
 */

import type { ReactNode } from "react";
import { Bold, IndentDecrease, IndentIncrease, ListTodo, Redo2, Undo2 } from "../icons";
import styles from "./MarkdownEditor.module.css";

export type ToolbarCommand = "undo" | "redo" | "indent" | "outdent" | "task" | "bold";

/** What the toolbar reflects of the editor: which way its history can go, and which way the caret's list item
 *  can move. */
export interface ToolbarState {
  canUndo: boolean;
  canRedo: boolean;
  canIndent: boolean;
  canOutdent: boolean;
}

interface EditorToolbarProps {
  state: ToolbarState;
  onCommand: (command: ToolbarCommand) => void;
}

interface ToolbarButtonProps {
  label: string;
  enabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}

/** A button that never takes the focus. It is marked disabled rather than made so, and so still takes the tap
 *  itself: nothing behind it reacts, and the keyboard stays up. */
function ToolbarButton({ label, enabled = true, onPress, children }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      className={styles.toolbarButton}
      tabIndex={-1}
      aria-label={label}
      title={label}
      aria-disabled={!enabled}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (enabled) onPress();
      }}
    >
      {children}
    </button>
  );
}

export function EditorToolbar({ state, onCommand }: EditorToolbarProps) {
  return (
    <div className={styles.toolbar} role="toolbar" aria-label="Formatting">
      <ToolbarButton label="Undo" enabled={state.canUndo} onPress={() => onCommand("undo")}>
        <Undo2 size={18} aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton label="Redo" enabled={state.canRedo} onPress={() => onCommand("redo")}>
        <Redo2 size={18} aria-hidden="true" />
      </ToolbarButton>
      <span className={styles.toolbarGap} />
      <ToolbarButton label="Indent" enabled={state.canIndent} onPress={() => onCommand("indent")}>
        <IndentIncrease size={18} aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton label="Outdent" enabled={state.canOutdent} onPress={() => onCommand("outdent")}>
        <IndentDecrease size={18} aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton label="To-do item" onPress={() => onCommand("task")}>
        <ListTodo size={18} aria-hidden="true" />
      </ToolbarButton>
      <ToolbarButton label="Bold" onPress={() => onCommand("bold")}>
        <Bold size={18} aria-hidden="true" />
      </ToolbarButton>
    </div>
  );
}
