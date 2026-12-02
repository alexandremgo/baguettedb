import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { listChanges, redoLastChange, revertChangeBatch, undoLastChange } from "../api/changes";

/** The number of entries asked for in one page of the change log. */
const pageSize = 50;

/** useChanges reads a bdb's change log page by page, newest first. */
export function useChanges(bdbId: string) {
  return useInfiniteQuery({
    queryKey: ["changes", bdbId],
    queryFn: ({ pageParam }) => listChanges(bdbId, pageSize, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next_before,
  });
}

/**
 * useReverseChange returns the three mutations that reverse a change: undo my last change, redo it, and revert a
 * given batch.
 *
 * Each of them writes rows, so everything that was read from the bdb is loaded again when it succeeds.
 */
export function useReverseChange(bdbId: string) {
  const queryClient = useQueryClient();
  const reloadBdb = () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey.includes(bdbId) });
  return {
    undo: useMutation({ mutationFn: () => undoLastChange(bdbId), onSuccess: reloadBdb }),
    redo: useMutation({ mutationFn: () => redoLastChange(bdbId), onSuccess: reloadBdb }),
    revert: useMutation({ mutationFn: (batchId: string) => revertChangeBatch(bdbId, batchId), onSuccess: reloadBdb }),
  };
}
