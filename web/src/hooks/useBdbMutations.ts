import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  favoriteBdb,
  recordBdbVisit,
  unfavoriteBdb,
  createBdb,
  updateBdb,
  deleteBdb,
  restoreBdb,
  reorderBdbs,
  updateMemberRole,
  removeMember,
} from "../api/bdbs";
import type { Bdb, CreateBdbRequest, UpdateBdbRequest } from "../api/bdbs";
import { createBdbFromStarter } from "../api/starters";
import type { CreateFromStarterRequest } from "../api/starters";

/** Creates a new bdb and invalidates the bdbs list cache. */
export function useCreateBdb() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateBdbRequest) => createBdb(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
    },
  });
}

/** Creates a bdb seeded from a starter and invalidates the bdbs list cache. */
export function useCreateBdbFromStarter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateFromStarterRequest) => createBdbFromStarter(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
    },
  });
}

/** Updates a bdb and invalidates both the list and detail caches. */
export function useUpdateBdb() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateBdbRequest }) => updateBdb(id, data),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
      queryClient.invalidateQueries({ queryKey: ["bdbs", id] });
    },
  });
}

/** Deletes a bdb and invalidates the bdbs list cache. */
export function useDeleteBdb() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteBdb(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
    },
  });
}

/** Restores a soft-deleted bdb within its grace period and refreshes the list + detail caches. */
export function useRestoreBdb() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => restoreBdb(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
      queryClient.invalidateQueries({ queryKey: ["bdbs", id] });
    },
  });
}

/**
 * Rearranges the caller's bdb list. The cache is rewritten optimistically so the list settles under
 * the pointer instead of snapping back for a round-trip, and is restored if the request fails.
 */
export function useReorderBdbs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bdbIds: string[]) => reorderBdbs(bdbIds),
    onMutate: async (bdbIds: string[]) => {
      // Cancels in-flight list fetches so a response from before the drag can't overwrite it.
      await queryClient.cancelQueries({ queryKey: ["bdbs"] });
      const previous = queryClient.getQueryData<Bdb[]>(["bdbs"]);

      if (previous) {
        const byId = new Map(previous.map((bdb) => [bdb.id, bdb]));
        const reordered = bdbIds
          .map((id) => byId.get(id))
          .filter((bdb): bdb is Bdb => bdb !== undefined);
        queryClient.setQueryData<Bdb[]>(["bdbs"], reordered);
      }

      return { previous };
    },
    onError: (_err, _bdbIds, context) => {
      if (context?.previous) {
        queryClient.setQueryData<Bdb[]>(["bdbs"], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
    },
  });
}

/** Updates a member's role and invalidates the bdb detail cache. */
export function useUpdateMemberRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ bdbId, userId, role }: { bdbId: string; userId: string; role: string }) =>
      updateMemberRole(bdbId, userId, { role }),
    onSuccess: (_, { bdbId }) => {
      queryClient.invalidateQueries({ queryKey: ["bdbs", bdbId] });
    },
  });
}

/** Removes a member from a bdb and invalidates the bdb detail cache. */
export function useRemoveMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ bdbId, userId }: { bdbId: string; userId: string }) =>
      removeMember(bdbId, userId),
    onSuccess: (_, { bdbId }) => {
      queryClient.invalidateQueries({ queryKey: ["bdbs", bdbId] });
    },
  });
}

/** Sets a field of one bdb in the cached list and in its own cache entry, so the sidebar and its page agree at once. */
function patchCachedBdb(queryClient: ReturnType<typeof useQueryClient>, id: string, change: Partial<Bdb>) {
  queryClient.setQueryData<Bdb[]>(["bdbs"], (list) => list?.map((bdb) => (bdb.id === id ? { ...bdb, ...change } : bdb)));
  queryClient.setQueryData<Bdb>(["bdbs", id], (bdb) => (bdb ? { ...bdb, ...change } : bdb));
}

/** Stars or unstars a bdb in the caller's list, showing the change before the server answers: a newly starred bdb
 *  moves to the top of the list, as the server places it. */
export function useSetFavorite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      favorite ? favoriteBdb(id) : unfavoriteBdb(id),
    onMutate: async ({ id, favorite }) => {
      await queryClient.cancelQueries({ queryKey: ["bdbs"] });
      const previous = queryClient.getQueryData<Bdb[]>(["bdbs"]);
      const current = previous?.find((bdb) => bdb.id === id)?.my_favorited_at;
      patchCachedBdb(queryClient, id, {
        my_favorited_at: favorite ? (current ?? new Date().toISOString()) : undefined,
      });
      if (favorite && !current) {
        queryClient.setQueryData<Bdb[]>(["bdbs"], (list) =>
          list ? [...list.filter((bdb) => bdb.id === id), ...list.filter((bdb) => bdb.id !== id)] : list,
        );
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData<Bdb[]>(["bdbs"], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"] });
    },
  });
}

/** Records that the caller opened a bdb and moves it up their recently visited bdbs right away. Once the server has
 *  it, the list is fetched again, for a list that loaded before the visit was saved. A failed record is only a missed
 *  visit, so it is not reported. */
export function useRecordBdbVisit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => recordBdbVisit(id),
    onMutate: (id: string) => {
      patchCachedBdb(queryClient, id, { my_last_visited_at: new Date().toISOString() });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bdbs"], exact: true });
    },
  });
}
