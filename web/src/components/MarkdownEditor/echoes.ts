/**
 * Tells an editor's own text coming back from its form apart from a text set from outside.
 *
 * An editor hands each edit up, and the form hands the text back down a moment later. On a slow device a second
 * edit can land in between: the text coming down is then one edit behind the editor, and writing it back would
 * drop that edit and reset the caret. Remembering every text handed up, until it has come back, tells the two
 * cases apart.
 */

/** The texts remembered at most: a form that never hands a text back must not make the list grow for ever. */
const maxPending = 50;

/** Records a text the editor hands up. */
export function noteEmitted(pending: string[], text: string) {
  pending.push(text);
  if (pending.length > maxPending) pending.shift();
}

/**
 * Whether a text coming down is one the editor handed up, and so not to be written back into it.
 *
 * A text found in the list is an echo: it and the ones handed up before it are forgotten, since a form that skips
 * a render never hands those back. Any other text was set from outside, and nothing handed up before it is
 * expected back.
 */
export function isEcho(pending: string[], text: string): boolean {
  const index = pending.lastIndexOf(text);
  if (index === -1) {
    pending.length = 0;
    return false;
  }
  pending.splice(0, index + 1);
  return true;
}
