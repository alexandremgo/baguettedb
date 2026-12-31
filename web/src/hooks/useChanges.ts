import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getWholeChange, listChanges, redoLastChange, revertChangeBatch, undoLastChange } from "../api/changes";

/** The number of entries asked for in one page of the change log. */
const pageSize = 50;

/**
 * useChanges reads a bdb's change log page by page, newest first.
 *
 * It reads the log again each time it mounts. A save made anywhere else in the app adds a change, and the list
 * would otherwise keep showing what it had loaded before.
 */
export function useChanges(bdbId: string) {
  return useInfiniteQuery({
    queryKey: ["changes", bdbId],
    queryFn: ({ pageParam }) => listChanges(bdbId, pageSize, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next_before,
    refetchOnMount: "always",
  });
}

/**
 * useWholeChange reads the entries of one change with all their values whole. It only makes the request once
 * `enabled` is true, so the whole values are loaded when the reader asks for them and not before.
 *
 * A recorded change never changes, so its whole values are kept for as long as the page is open.
 */
export function useWholeChange(bdbId: string, batchId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["changes", bdbId, "whole", batchId],
    queryFn: () => getWholeChange(bdbId, batchId),
    enabled,
    staleTime: Infinity,
  });
}

/** A change to reverse: the batch to revert, none for an undo or a redo, and whether the data it loses is accepted. */
export interface Reversal {
  batchId?: string;
  confirmDataLoss: boolean;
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
    undo: useMutation({
      mutationFn: ({ confirmDataLoss }: Reversal) => undoLastChange(bdbId, confirmDataLoss),
      onSuccess: reloadBdb,
    }),
    redo: useMutation({
      mutationFn: ({ confirmDataLoss }: Reversal) => redoLastChange(bdbId, confirmDataLoss),
      onSuccess: reloadBdb,
    }),
    revert: useMutation({
      mutationFn: ({ batchId = "", confirmDataLoss }: Reversal) => revertChangeBatch(bdbId, batchId, confirmDataLoss),
      onSuccess: reloadBdb,
    }),
  };
}
