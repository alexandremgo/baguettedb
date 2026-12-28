/** Redirects to home if not authenticated, keeping the page asked for. Wraps protected routes. */

import { useEffect, useRef } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../auth";
import { forgetReturnPage, rememberReturnPage } from "../../auth/returnPage";
import { SkeletonRows } from "../Skeleton";
import styles from "./RequireAuth.module.css";

export function RequireAuth() {
  const { isAuthenticated, isLoading } = useAuth();
  const { pathname, search } = useLocation();
  const page = pathname + search;

  // Someone who opened a link signed out comes back to it once signed in. Signing out keeps no page: the next person to
  // sign in here may be someone else.
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (isLoading) return;
    if (isAuthenticated) {
      wasSignedIn.current = true;
      forgetReturnPage();
    } else if (!wasSignedIn.current) {
      rememberReturnPage(page);
    }
  }, [isAuthenticated, isLoading, page]);

  if (isLoading) {
    return (
      <div className={styles.loading}>
        <SkeletonRows />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
