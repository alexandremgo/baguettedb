/** The page a person asked for before signing in, kept in the tab while they sign in. */

const RETURN_PAGE_KEY = "return_page";

/** Keeps path, a path of the app with its query, as the page to show after the next sign-in. */
export function rememberReturnPage(path: string): void {
  sessionStorage.setItem(RETURN_PAGE_KEY, path);
}

/** Forgets the page kept, once it shows. */
export function forgetReturnPage(): void {
  sessionStorage.removeItem(RETURN_PAGE_KEY);
}

/**
 * Returns where a person goes once signed in: the invite they opened first, else the page they asked for, else their
 * bdbs.
 */
export function pageAfterSignIn(): string {
  const inviteToken = sessionStorage.getItem("invite_token");
  if (inviteToken) return `/invite/${inviteToken}`;
  return sessionStorage.getItem(RETURN_PAGE_KEY) ?? "/bdbs";
}
