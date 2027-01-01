/** The Changes tab of a bdb: the recent changes, who made them, and the buttons to undo, redo or revert one. */

import { useState } from "react";
import {
  type ChangeConflict,
  type ChangedValue,
  type ChangeEntry,
  conflictOf,
  dataLossOf,
  type DiffLine,
  type TextDiff,
} from "../../api/changes";
import type { Member } from "../../api/bdbs";
import type { DataLoss, QueryResult } from "../../api/databases";
import { useAuth } from "../../auth";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { EmptyState } from "../../components/EmptyState";
import {
  ChevronDown,
  ChevronRight,
  History,
  Redo2,
  RefreshCw,
  Undo2,
  UnfoldVertical,
} from "../../components/icons";
import { SkeletonRows } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { useChanges, useReverseChange, useWholeChange } from "../../hooks/useChanges";
import { changedColumns, changeValueText, joinBatches, summarizeBatch } from "../../utils/changeSummary";
import { lostSentence, missingSentence } from "../../utils/dataLoss";
import { diffParts, foldLines, isCutValue } from "../../utils/textDiff";
import styles from "./ChangesTab.module.css";
import { DataLossDialog } from "./DataLossDialog";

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

/**
 * Returns a message from the server with its first letter in upper case. The server writes its error messages in
 * lower case ("nothing to undo"), which reads wrong when the tab shows one on its own.
 */
function asSentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1);
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? asSentence(error.message) : fallback;
}

const signs = { same: " ", removed: "−", added: "+" } as const;

function DiffLineRow({ line }: { line: DiffLine }) {
  const Line = line.kind === "removed" ? "del" : line.kind === "added" ? "ins" : "div";
  return (
    <Line className={[styles.line, styles[line.kind]].join(" ")}>
      <span className={styles.sign} aria-hidden="true">
        {signs[line.kind]}
      </span>
      <span className={styles.lineText}>{line.text}</span>
    </Line>
  );
}

/**
 * The whole values of one entry, loaded when the reader asks for them. The list only has reduced values, so the
 * full text of a long value comes from a second request, made once for the whole change.
 */
interface WholeValues {
  /** Asks for the whole values. It makes the request the first time, and does nothing after that. */
  ask: () => void;
  /** True while the request is running. */
  loading: boolean;
  /** True when the request failed. */
  failed: boolean;
  /** The entry with its whole values, once they are loaded. */
  entry?: ChangeEntry;
}

/** Shows a line that says the whole text could not be loaded. */
function WholeTextError() {
  return <p className={styles.wholeError}>Couldn't load the whole text.</p>;
}

/**
 * Shows what an update changed in a text of several lines: its diff. A removed line is red, an added line is green.
 *
 * A fold shows the number of unchanged lines at its place. It is a button: a press asks for the whole text and
 * shows those lines. "Show the whole text" does the same for every fold at once.
 */
function TextDiffView({ diff, wholeAfter, whole }: { diff: TextDiff; wholeAfter?: string; whole: WholeValues }) {
  // The folds that the reader opened, by their index among the parts.
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [all, setAll] = useState(false);
  const parts = diffParts(diff);
  const hasFold = parts.some((part) => part.kind === "fold");
  const asked = all || opened.size > 0;

  return (
    <>
      <div className={styles.diff}>
        {parts.map((part, at) => {
          if (part.kind !== "fold") return <DiffLineRow key={at} line={part} />;
          const open = all || opened.has(at);
          if (open && wholeAfter !== undefined) {
            return foldLines(part, wholeAfter).map((line, k) => <DiffLineRow key={`${at}-${k}`} line={line} />);
          }
          return (
            <button
              key={at}
              type="button"
              className={styles.fold}
              title="Show these lines"
              onClick={() => {
                setOpened(new Set(opened).add(at));
                whole.ask();
              }}
            >
              <UnfoldVertical size={14} aria-hidden="true" />
              {open && whole.loading
                ? "Loading…"
                : part.count === 1
                  ? "1 unchanged line"
                  : `${part.count} unchanged lines`}
            </button>
          );
        })}
      </div>
      {asked && whole.failed && <WholeTextError />}
      {hasFold && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            if (all) setOpened(new Set());
            else whole.ask();
            setAll(!all);
          }}
        >
          {all ? "Show the changes only" : "Show the whole text"}
        </Button>
      )}
    </>
  );
}

/**
 * Shows what an update changed in a text that has no diff: a long text of one line, or a text rewritten from start
 * to end. It shows the excerpt of the old and of the new text around the first change, with a line that says so.
 * "Show the whole text" asks for the two whole texts and shows them instead.
 */
function TextExcerptsView({
  before,
  after,
  wholeBefore,
  wholeAfter,
  whole,
}: {
  before: unknown;
  after: unknown;
  wholeBefore?: string;
  wholeAfter?: string;
  whole: WholeValues;
}) {
  const [all, setAll] = useState(false);
  const loaded = all && wholeBefore !== undefined && wholeAfter !== undefined;
  const sides: DiffLine[] = [
    { kind: "removed" as const, text: loaded ? wholeBefore : changeValueText(before) },
    { kind: "added" as const, text: loaded ? wholeAfter : changeValueText(after) },
  ].filter((side) => side.text !== "");
  return (
    <>
      {!loaded && <p className={styles.diffNote}>Only the passage around the first change is shown.</p>}
      <div className={styles.diff}>
        {sides.map((side) => (
          <DiffLineRow key={side.kind} line={side} />
        ))}
      </div>
      {all && whole.failed && <WholeTextError />}
      <Button
        size="sm"
        variant="ghost"
        loading={all && whole.loading}
        onClick={() => {
          if (!all) whole.ask();
          setAll(!all);
        }}
      >
        {all ? "Show the passage only" : "Show the whole text"}
      </Button>
    </>
  );
}

/**
 * Shows one value of a row. A missing value is shown as a dash.
 *
 * A text that the list cut shows its excerpt, with a "Show the whole text" button that asks for the whole value.
 */
function Value({ value, wholeValue, whole }: { value: unknown; wholeValue?: string; whole: WholeValues }) {
  const [all, setAll] = useState(false);
  const text = changeValueText(value);
  if (text === "") return <span className={styles.none}>—</span>;
  if (!isCutValue(value)) return text;
  return (
    <>
      <div>{all && wholeValue !== undefined ? wholeValue : text}</div>
      {all && whole.failed && <WholeTextError />}
      <Button
        size="sm"
        variant="ghost"
        loading={all && whole.loading}
        onClick={() => {
          if (!all) whole.ask();
          setAll(!all);
        }}
      >
        {all ? "Show less" : "Show the whole text"}
      </Button>
    </>
  );
}

/** Shows one entry of a change: the values of a row before and after, or the statement of a schema change. */
function EntryDetail({ entry, whole }: { entry: ChangeEntry; whole: WholeValues }) {
  if (entry.kind === "DDL") {
    return (
      <div className={styles.entry}>
        <div className={styles.entryTitle}>
          {operationLabels[entry.operation] ?? entry.operation} {(entry.object_type ?? "").toLowerCase()}{" "}
          {entry.object_name}
        </div>
        {entry.ddl_statement && <pre className={styles.statement}>{entry.ddl_statement}</pre>}
        {entry.data_loss && <p className={styles.lost}>{lostSentence(entry.data_loss)}</p>}
      </div>
    );
  }
  const isUpdate = entry.operation === "UPDATE";
  // The whole text of a column, once the whole values are loaded. It is undefined before that.
  const wholeText = (values: Record<string, unknown> | undefined, column: string) =>
    whole.entry ? changeValueText(values?.[column]) : undefined;
  // An update shows the columns that it changed. An insert or a delete shows every column of the row.
  const values = (isUpdate ? changedColumns(entry) : Object.keys(entry.new_values ?? entry.old_values ?? {})).map(
    (column) => ({
      column,
      before: entry.old_values?.[column],
      after: entry.new_values?.[column],
      diff: entry.text_diffs?.[column],
      wholeBefore: wholeText(whole.entry?.old_values, column),
      wholeAfter: wholeText(whole.entry?.new_values, column),
    }),
  );
  // A text that an update changed, and that has a diff or is cut, is shown on the full width, under the table.
  // The other values are short enough to be read side by side in the table.
  const compared = (value: (typeof values)[number]) =>
    isUpdate && (value.diff !== undefined || isCutValue(value.before) || isCutValue(value.after));
  const beside = values.filter((value) => !compared(value));
  return (
    <div className={styles.entry}>
      <div className={styles.entryTitle}>
        {operationLabels[entry.operation] ?? entry.operation} row {entry.row_id} in {entry.table_name}
      </div>
      {beside.length > 0 && (
        <table className={styles.values}>
          <thead>
            <tr>
              <th>Column</th>
              {entry.operation !== "INSERT" && <th>Before</th>}
              {entry.operation !== "DELETE" && <th>After</th>}
            </tr>
          </thead>
          <tbody>
            {beside.map(({ column, before, after, wholeBefore, wholeAfter }) => (
              <tr key={column}>
                <td className={styles.column}>{column}</td>
                {entry.operation !== "INSERT" && (
                  <td>
                    <Value value={before} wholeValue={wholeBefore} whole={whole} />
                  </td>
                )}
                {entry.operation !== "DELETE" && (
                  <td>
                    <Value value={after} wholeValue={wholeAfter} whole={whole} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {values.filter(compared).map(({ column, before, after, diff, wholeBefore, wholeAfter }) => (
        <div key={column} className={styles.longValue}>
          <div className={styles.longName}>{column}</div>
          {diff ? (
            <TextDiffView diff={diff} wholeAfter={wholeAfter} whole={whole} />
          ) : (
            <TextExcerptsView
              before={before}
              after={after}
              wholeBefore={wholeBefore}
              wholeAfter={wholeAfter}
              whole={whole}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Shows the entries of an opened change. It loads the whole values of the change the first time that one of its
 * entries asks for them, with one request for the whole change, and gives each entry its own.
 */
function BatchEntries({ bdbId, batchId, entries }: { bdbId: string; batchId: string; entries: ChangeEntry[] }) {
  const [asked, setAsked] = useState(false);
  const wholeChange = useWholeChange(bdbId, batchId, asked);
  return entries.map((entry) => (
    <EntryDetail
      key={entry.id}
      entry={entry}
      whole={{
        ask: () => setAsked(true),
        loading: asked && wholeChange.isPending,
        failed: wholeChange.isError,
        entry: wholeChange.data?.find((whole) => whole.id === entry.id),
      }}
    />
  ));
}

/** Shows the value that stopped a revert: the column and the row, the value that the change wrote, and the value
 *  that the row has now. */
function ChangedValueDetail({ value }: { value: ChangedValue }) {
  return (
    <div className={styles.changedValue}>
      <p>
        Column <code>{value.column}</code> of row {value.row_id} in <code>{value.table_name}</code>:
      </p>
      <dl>
        <dt>This change wrote</dt>
        <dd>{value.expected}</dd>
        <dt>The row now has</dt>
        <dd>{value.current}</dd>
      </dl>
    </div>
  );
}

/** The three ways to reverse a change: the message of a success, of a failure, and the button that accepts a loss. */
const reversals = {
  undo: { done: "Undone", failed: "Couldn't undo", anyway: "Undo anyway" },
  redo: { done: "Redone", failed: "Couldn't redo", anyway: "Redo anyway" },
  revert: { done: "Change reverted", failed: "Couldn't revert the change", anyway: "Revert anyway" },
} as const;

/** The number of rows that an opened change shows at first. A button then shows the others. */
const entriesShown = 20;

export function ChangesTab({ bdbId, members }: ChangesTabProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const changes = useChanges(bdbId);
  const mutations = useReverseChange(bdbId);
  const { undo, redo, revert } = mutations;
  const [openBatch, setOpenBatch] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // The last revert that the server refused, with its conflict. It is shown under the change that was to revert.
  const [refused, setRefused] = useState<{ batchId: string; conflict: ChangeConflict } | null>(null);
  // The reversal that the server refused because it loses rows for good, until the reader accepts it or gives up.
  const [losing, setLosing] = useState<{
    action: keyof typeof reversals;
    batchId?: string;
    losses: DataLoss[];
  } | null>(null);

  const batches = joinBatches((changes.data?.pages ?? []).map((page) => page.batches));
  const inTheWay = new Set((refused?.conflict.blocked_by ?? []).map((blocker) => blocker.batch_id));

  function nameOf(userId: string): string {
    if (userId === user?.id) return "You";
    const member = members.find((m) => m.user_id === userId);
    const name = `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim();
    return name || member?.email || "A former member";
  }

  /**
   * Runs an undo, a redo, or the revert of `batchId`, then shows a toast with the result. When it would lose rows for
   * good, it opens the dialog that asks first.
   */
  function reverse(action: keyof typeof reversals, batchId?: string, confirmDataLoss = false) {
    const { done, failed } = reversals[action];
    setRefused(null);
    mutations[action].mutate(
      { batchId, confirmDataLoss },
      {
        onSuccess: (result: QueryResult) => {
          setLosing(null);
          const missing = missingSentence(result.not_restored);
          if (missing) toast(`${done}. ${missing}`, "default", 10_000);
          else toast(done, "success");
        },
        onError: (error) => {
          const losses = dataLossOf(error);
          if (losses) {
            setLosing({ action, batchId, losses });
            return;
          }
          setLosing(null);
          const conflict = conflictOf(error);
          if (conflict && batchId) setRefused({ batchId, conflict });
          else toast(conflict ? asSentence(conflict.reason) : messageOf(error, failed), "error");
        },
      },
    );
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
            aria-label="Refresh"
            title="Refresh"
            // The pages already loaded are all read again. Loading an older page is not a refresh.
            loading={changes.isRefetching && !changes.isFetchingNextPage}
            onClick={() => void changes.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={undo.isPending}
            onClick={() => reverse("undo")}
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
            onClick={() => reverse("redo")}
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
                          {batch.entries.some((entry) => entry.data_loss) && (
                            <Badge variant="destructive" className={styles.badge}>
                              Data lost
                            </Badge>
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
                      loading={revert.isPending && revert.variables.batchId === batch.batch_id}
                      onClick={() => reverse("revert", batch.batch_id)}
                    >
                      Revert
                    </Button>
                  </div>

                  {refused?.batchId === batch.batch_id && (
                    <div className={styles.refused} role="alert">
                      <p>This change can't be reverted as things are: something it wrote has changed since.</p>
                      {/* The hint that lists the blocking entries by number is not shown: the list marks them. */}
                      {(refused.conflict.resolution_hints ?? [])
                        .filter((hint) => !hint.startsWith("Blocked by"))
                        .map((hint) => (
                          <p key={hint}>{hint}</p>
                        ))}
                      {refused.conflict.changed_value ? (
                        <ChangedValueDetail value={refused.conflict.changed_value} />
                      ) : (
                        <p className={styles.reason}>{asSentence(refused.conflict.reason)}</p>
                      )}
                    </div>
                  )}

                  {open && (
                    <div className={styles.entries}>
                      <BatchEntries bdbId={bdbId} batchId={batch.batch_id} entries={shown} />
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

      <DataLossDialog
        losses={losing?.losses ?? null}
        confirmLabel={losing ? reversals[losing.action].anyway : ""}
        loading={losing !== null && mutations[losing.action].isPending}
        onConfirm={() => losing && reverse(losing.action, losing.batchId, true)}
        onClose={() => setLosing(null)}
      />
    </section>
  );
}
