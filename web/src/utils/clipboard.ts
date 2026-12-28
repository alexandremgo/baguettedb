/** Copying to the clipboard. */

/**
 * Copies text to the clipboard and reports whether it did. Call it from a click: a browser refuses a copy the person
 * didn't ask for.
 *
 * A browser offers navigator.clipboard only to a page served over HTTPS or from the machine itself. An instance opened
 * from another device over plain HTTP gets the older way of copying.
 */
export async function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard) return copySelected(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copySelected(text);
  }
}

/** Copies text by selecting it in a field out of sight, then gives the focus back. Reports whether it did. */
function copySelected(text: string): boolean {
  const focused = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  // Read-only, so a phone doesn't open its keyboard.
  field.readOnly = true;
  field.style.position = "fixed";
  field.style.top = "0";
  field.style.opacity = "0";
  // An open dialog keeps the rest of the page from taking the focus, so the field goes inside it, the innermost one
  // when they are nested.
  const dialogs = document.querySelectorAll("dialog:modal");
  (dialogs[dialogs.length - 1] ?? document.body).append(field);
  // The page stays where it is: a popover closes when it scrolls.
  field.focus({ preventScroll: true });
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
