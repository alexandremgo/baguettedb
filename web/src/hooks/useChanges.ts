import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { listChanges, redoLastChange, revertChangeBatch, undoLastChange } from "../api/changes";

/** How many entries one page of the change log asks for. */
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

/** useReverseChange gives the three ways of reversing a change: undoing or redoing one's own last one, and
 *  reverting a given batch. Each rewrites rows, so everything read from the bdb is loaded again after it. */
export function useReverseChange(bdbId: string) {
  const queryClient = useQueryClient();
  const reloadBdb = () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey.includes(bdbId) });
  return {
    undo: useMutation({ mutationFn: () => undoLastChange(bdbId), onSuccess: reloadBdb }),
    redo: useMutation({ mutationFn: () => redoLastChange(bdbId), onSuccess: reloadBdb }),
    revert: useMutation({ mutationFn: (batchId: string) => revertChangeBatch(bdbId, batchId), onSuccess: reloadBdb }),
  };
}
