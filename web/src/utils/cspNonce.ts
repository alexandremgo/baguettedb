/**
 * The style nonce the server put in the page's csp-nonce meta tag. Its Content-Security-Policy admits a <style>
 * element inserted at runtime only when the element carries this nonce.
 */

/** What index.html holds where the server writes the nonce; the dev server leaves it as is. */
const NONCE_PLACEHOLDER = "__CSP_NONCE__";

/** Returns the nonce held in a csp-nonce meta tag's content, or undefined when the server wrote none. */
export function nonceFromMeta(content: string | null | undefined): string | undefined {
  if (!content || content === NONCE_PLACEHOLDER) return undefined;
  return content;
}

/** Returns this page's style nonce, or undefined when it has none (the dev server, which sends no policy). */
export function styleNonce(): string | undefined {
  return nonceFromMeta(document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content);
}
