import { createContext } from "react";

/** Takes the function that opens the shown view's add dialog, or null when the view has none, so a menu outside the
 *  view, such as the page's Actions menu, can open it. A view inside a row's details never registers. */
export type RegisterAddOpener = (open: (() => void) | null) => void;

export const AddOpenerContext = createContext<RegisterAddOpener | null>(null);
