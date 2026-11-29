/** The changes of a bdb: what was written lately, by whom, with the ways to take a change back. */

import { useState } from "react";
import { type ChangeBatch, type ChangeConflict, type ChangeEntry, conflictOf } from "../../api/changes";
import type { Member } from "../../api/bdbs";
import { useAuth } from "../../auth";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { EmptyState } from "../../components/EmptyState";
import { ChevronDown, ChevronRight, History, Redo2, Undo2 } from "../../components/icons";
import { SkeletonRows } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { useChanges, useReverseChange } from "../../hooks/useChanges";
import { changedColumns, formatChangeValue, joinBatches, summarizeBatch } from "../../utils/changeSummary";
import styles from "./ChangesTab.module.css";

interface ChangesTabProps {
  bdbId: string;
  members: Member[];
}

const originLabels = { undo: "Undo", redo: "Redo", revert: "Revert" } as const;

const operationLabels: Record<string, string> = {
  INSERT: "Added",
  UPDATE: "Updated",
  DELETE: "Deleted",
  CREATE: "Created",
  DROP: "Dropped",
  ALTER: "Changed",
};

const whenFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : whenFormat.format(date);
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** The before and after of one row, or the statement of one schema change. */
function EntryDetail({ entry }: { entry: ChangeEntry }) {
  if (entry.kind === "DDL") {
    return (
      <div className={styles.entry}>
        <div className={styles.entryTitle}>
          {operationLabels[entry.operation] ?? entry.operation} {(entry.object_type ?? "").toLowerCase()}{" "}
          {entry.object_name}
        </div>
        {entry.ddl_statement && <pre className={styles.statement}>{entry.ddl_statement}</pre>}
      </div>
    );
  }
  // An update shows what it changed; an insert or a delete, the whole row.
  const columns =
    entry.operation === "UPDATE" ? changedColumns(entry) : Object.keys(entry.new_values ?? entry.old_values ?? {});
  const value = (values: Record<string, unknown> | undefined, column: string) => {
    const text = formatChangeValue(values?.[column]);
    return text === "" ? <span className={styles.none}>—</span> : text;
  };
  return (
    <div className={styles.entry}>
      <div className={styles.entryTitle}>
        {operationLabels[entry.operation] ?? entry.operation} row {entry.row_id} in {entry.table_name}
      </div>
      {columns.length > 0 && (
        <table className={styles.values}>
          <thead>
            <tr>
              <th>Column</th>
              {entry.operation !== "INSERT" && <th>Before</th>}
              {entry.operation !== "DELETE" && <th>After</th>}
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => (
              <tr key={column}>
                <td className={styles.column}>{column}</td>
                {entry.operation !== "INSERT" && <td>{value(entry.old_values, column)}</td>}
                {entry.operation !== "DELETE" && <td>{value(entry.new_values, column)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** How many rows a change shows when opened before it asks to show them all. */
const entriesShown = 20;

export function ChangesTab({ bdbId, members }: ChangesTabProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const changes = useChanges(bdbId);
  const { undo, redo, revert } = useReverseChange(bdbId);
  const [openBatch, setOpenBatch] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // The revert the server last refused, with why, shown under the change it was asked for.
  const [refused, setRefused] = useState<{ batchId: string; conflict: ChangeConflict } | null>(null);

  const batches = joinBatches((changes.data?.pages ?? []).map((page) => page.batches));
  const inTheWay = new Set((refused?.conflict.blocked_by ?? []).map((blocker) => blocker.batch_id));

  function nameOf(userId: string): string {
    if (userId === user?.id) return "You";
    const member = members.find((m) => m.user_id === userId);
    const name = `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim();
    return name || member?.email || "A former member";
  }

  /** Runs an undo or a redo, and says how it went. */
  function reverseMine(action: typeof undo, done: string, failed: string) {
    setRefused(null);
    action.mutate(undefined, {
      onSuccess: () => toast(done, "success"),
      onError: (error) => toast(conflictOf(error)?.reason ?? messageOf(error, failed), "error"),
    });
  }

  function revertBatch(batch: ChangeBatch) {
    setRefused(null);
    revert.mutate(batch.batch_id, {
      onSuccess: () => toast("Change reverted", "success"),
      onError: (error) => {
        const conflict = conflictOf(error);
        if (conflict) setRefused({ batchId: batch.batch_id, conflict });
        else toast(messageOf(error, "Couldn't revert the change"), "error");
      },
    });
  }

  function toggle(batchId: string) {
    setOpenBatch(openBatch === batchId ? null : batchId);
    setShowAll(false);
  }

  return (
    <section className={styles.container}>
      <div className={styles.header}>
        <p className={styles.intro}>
          The changes of the last 7 days. Reverting one adds a new change that puts things back.
        </p>
        <div className={styles.mine}>
          <Button
            size="sm"
            variant="secondary"
            loading={undo.isPending}
            onClick={() => reverseMine(undo, "Undone", "Couldn't undo")}
          >
            <span className={styles.withIcon}>
              <Undo2 size={14} aria-hidden="true" />
              Undo my last change
            </span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={redo.isPending}
            onClick={() => reverseMine(redo, "Redone", "Couldn't redo")}
          >
            <span className={styles.withIcon}>
              <Redo2 size={14} aria-hidden="true" />
              Redo
            </span>
          </Button>
        </div>
      </div>

      {changes.isLoading && <SkeletonRows />}
      {changes.error && <p className={styles.error}>{messageOf(changes.error, "Couldn't load the changes")}</p>}

      {changes.data && batches.length === 0 && (
        <Card>
          <EmptyState icon={History} title="No changes in the last 7 days" />
        </Card>
      )}

      {batches.length > 0 && (
        <Card>
          <ul className={styles.list}>
            {batches.map((batch) => {
              const open = openBatch === batch.batch_id;
              const shown = open && !showAll ? batch.entries.slice(0, entriesShown) : batch.entries;
              return (
                <li key={batch.batch_id} className={styles.item}>
                  <div className={styles.row}>
                    <button
                      type="button"
                      className={styles.summary}
                      aria-expanded={open}
                      onClick={() => toggle(batch.batch_id)}
                    >
                      {open ? (
                        <ChevronDown size={16} aria-hidden="true" className={styles.chevron} />
                      ) : (
                        <ChevronRight size={16} aria-hidden="true" className={styles.chevron} />
                      )}
                      <span className={styles.text}>
                        <span className={styles.what}>
                          {summarizeBatch(batch)}
                          {batch.origin !== "change" && (
                            <Badge className={styles.badge}>{originLabels[batch.origin]}</Badge>
                          )}
                          {inTheWay.has(batch.batch_id) && (
                            <Badge variant="destructive" className={styles.badge}>
                              In the way
                            </Badge>
                          )}
                        </span>
                        <span className={styles.who}>
                          {nameOf(batch.changed_by)}, {formatWhen(batch.changed_at)}
                        </span>
                      </span>
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={revert.isPending && revert.variables === batch.batch_id}
                      onClick={() => revertBatch(batch)}
                    >
                      Revert
                    </Button>
                  </div>

                  {refused?.batchId === batch.batch_id && (
                    <div className={styles.refused} role="alert">
                      <p>This change can't be reverted as things are: something it wrote has changed since.</p>
                      {/* The hint listing the entries in the way by number is left out: the list marks them. */}
                      {(refused.conflict.resolution_hints ?? [])
                        .filter((hint) => !hint.startsWith("Blocked by"))
                        .map((hint) => (
                          <p key={hint}>{hint}</p>
                        ))}
                      <p className={styles.reason}>{refused.conflict.reason}</p>
                    </div>
                  )}

                  {open && (
                    <div className={styles.entries}>
                      {shown.map((entry) => (
                        <EntryDetail key={entry.id} entry={entry} />
                      ))}
                      {shown.length < batch.entries.length && (
                        <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
                          Show all {batch.entries.length} rows
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {changes.hasNextPage ? (
        <div className={styles.more}>
          <Button
            size="sm"
            variant="secondary"
            loading={changes.isFetchingNextPage}
            onClick={() => void changes.fetchNextPage()}
          >
            Load older changes
          </Button>
        </div>
      ) : (
        batches.length > 0 && <p className={styles.end}>Older changes are not kept.</p>
      )}
    </section>
  );
}
