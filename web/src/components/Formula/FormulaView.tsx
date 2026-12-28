/**
 * Runs and renders a single formula. A view auto-runs (when every prompt param is optional, with
 * the params acting as an inline filter over the default run) and renders
 * its rows with keyset "Load more" paging; if the view exposes `rowid` and its display declares a
 * `bulk` list, its rows become selectable and those actions appear as a toolbar; a slotted
 * `detail` view opens from a row click in a modal. An action formula runs from its own runner.
 * Mount this with `key={formula.id}` so switching formulas starts fresh.
 */

import { type ReactNode, startTransition, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { bdbCanWrite } from "../../api/bdbs";
import { ApiError } from "../../api/client";
import type { Formula } from "../../api/formulas";
import { roleColumn, runFormula } from "../../api/formulas";
import { Badge } from "../Badge";
import { Button } from "../Button";
import { ChevronDown, ChevronRight, Columns3, Info, Rows3 } from "../icons";
import { ExportFormulaDialog } from "../Export";
import { Menu, type MenuItem } from "../Menu";
import { Skeleton } from "../Skeleton";
import { useToast } from "../Toast";
import { QueryResultTable } from "../QueryResultTable";
import { formulaTitle } from "./selectors";
import { FormulaActionRunner } from "./FormulaActionRunner";
import { FormulaBoardView } from "./FormulaBoardView";
import { FormulaCalendarView } from "./FormulaCalendarView";
import { FormulaCardsView } from "./FormulaCardsView";
import { FormulaChecklistView } from "./FormulaChecklistView";
import { FormulaTableView } from "./FormulaTableView";
import { FilterChips } from "./FilterChips";
import { fieldsFromQuery, filterQuery } from "./filterQuery";
import { FormulaParamForm } from "./FormulaParamForm";
import type { RecordEdit } from "./cells";
import { FormulaRowDetail } from "./FormulaRowDetail";
import { FormulaSelectionActions } from "./FormulaSelectionActions";
import { useBdb } from "../../hooks/useBdb";
import { useFormulas } from "../../hooks/useFormulas";
import { useLaneLayout } from "../../hooks/useLaneLayout";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { STACKED_BREAKPOINT_QUERY } from "./LaneBoard";
import {
  buildExportParams,
  buildRunParams,
  defaultedSelects,
  emptyParamField,
  filterIsSet,
  missingVisibleRequired,
  visibleParams,
  windowRunParams,
  type ParamFieldValue,
} from "./params";
import { fromISODay, initialWindowOf, windowOf, type DayWindow } from "../../utils/calendar";
import { copyText } from "../../utils/clipboard";
import { columnPresentation } from "../../utils/columnDisplay";
import { viewLink } from "../../utils/rowLink";
import styles from "./FormulaView.module.css";

interface FormulaViewProps {
  bdbId: string;
  formula: Formula;
  /** "compact" strips the reading matter for app-like shells: no name/kind header (the shell's own header
   *  carries the name), the description behind an info toggle, Export CSV in an overflow menu, and no row
   *  counter unless more rows are loadable. Defaults to the browser shell's "full" layout. */
  chrome?: "full" | "compact";
  /** Actions the full layout's menu offers after the formula's own, such as the caller's sharing actions. */
  menuItems?: MenuItem[];
  /** A line the full layout shows under the header, such as what the formula is shared with. */
  annotation?: ReactNode;
  /** Set when the formula shows in a side panel: an action's form fills it, its button at the bottom. */
  inPanel?: boolean;
  /** Closes the panel the formula shows in: an action's bar then offers Cancel, or Close once it has run. */
  onClose?: () => void;
  /** The filters the view runs with, as filterQuery writes them; empty for none. */
  filters?: string;
  /** Runs the view with other filters, by changing filters. */
  onFilter?: (filters: string) => void;
  /** The day whose range a calendar shows, as an ISO day; null for the range it opens on. */
  day?: string | null;
  /** Moves a calendar to the range holding a day, or with null back to the one it opens on. */
  onDay?: (day: string | null) => void;
  /** The rowid of the row whose details are open; null when none are. */
  openRowId?: number | null;
  /** Opens the details of a row, or closes them with null. */
  onOpenRow?: (rowId: number | null) => void;
}

export function FormulaView({
  bdbId,
  formula,
  chrome = "full",
  menuItems = [],
  annotation,
  inPanel = false,
  onClose,
  filters = "",
  onFilter,
  day = null,
  onDay,
  openRowId = null,
  onOpenRow,
}: FormulaViewProps) {
  const compact = chrome === "compact";
  const promptParams = formula.params.filter(
    (p) => p.source === "prompt" || p.source === "lookup",
  );
  const isView = formula.kind === "view";
  const autoRun = isView && promptParams.every((p) => p.optional);

  // Only an editor/owner of a live bdb can run actions; a viewer sees views but no action controls.
  // null while the bdb is still loading, so gated UI holds off instead of flashing the viewer state.
  const { data: bdb } = useBdb(bdbId);
  const canWrite = bdb ? bdbCanWrite(bdb) : null;

  // Every attached formula (for display-slot resolution), the declared bulk list (the selection
  // toolbar, in array order), and the slotted row-detail view — an attached formula renders only
  // where the display config names it, in any mode.
  const { data: allFormulas = [] } = useFormulas(bdbId);
  const attached = allFormulas.filter(
    (f) => f.attached_to_formula_id === formula.id,
  );
  const bulkActions = (formula.display?.slots?.bulk ?? [])
    .map((ref) => attached.find((f) => f.id === ref))
    .filter((f): f is Formula => f != null);
  const detailRef = formula.display?.slots?.detail;
  const detailView = detailRef
    ? (attached.find((f) => f.id === detailRef) ?? null)
    : null;

  // An untouched filter panel holds the params' declared defaults — the view's run binds them when
  // the fields are omitted, so showing them keeps the visible filter state truthful.
  const [fields, setFields] = useState<Record<string, ParamFieldValue>>(() =>
    fieldsFromQuery(promptParams, filters),
  );
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // The form follows the filters when they change from outside, as when the bdb is opened again from the sidebar.
  const [shownFilters, setShownFilters] = useState(filters);
  if (filters !== shownFilters) {
    setShownFilters(filters);
    setFields(fieldsFromQuery(promptParams, filters));
    setSelected(new Set());
  }
  // The last Run: the filters it ran with, and its count, so running again with the same ones still refetches fresh rows.
  const [lastRun, setLastRun] = useState({ filters: "", count: 0 });
  const runCount = lastRun.filters === filters ? lastRun.count : 0;
  // The params the view runs with, or null while it waits for a required filter: a view opened with filters runs at once
  // when they fill the required ones, and one without waits for Run, unless it has none to fill.
  const filtered = fieldsFromQuery(promptParams, filters);
  const committedParams =
    runCount > 0 || (filters !== "" && !missingVisibleRequired(promptParams, filtered))
      ? buildRunParams(promptParams, filtered)
      : autoRun
        ? {}
        : null;
  // A calendar's visible days, bound to the view's window pair on every run; it opens on the display
  // config's own range, or on the week around today, and the header moves it.
  const [initialWindow] = useState<DayWindow>(() => initialWindowOf(formula.display?.window, new Date()));
  const calendarWindow = useMemo(() => {
    const date = day === null ? undefined : fromISODay(day);
    return date ? windowOf(formula.display?.window, date) : initialWindow;
  }, [day, formula.display?.window, initialWindow]);
  const moveCalendar = (next: DayWindow) => onDay?.(next.start === initialWindow.start ? null : next.start);
  const detailRowId = detailView ? openRowId : null;
  const setDetailRowId = (rowId: number | null) => onOpenRow?.(rowId);
  // The order a board or calendar reads its rows in, given as a row opens; the load order serves otherwise.
  const [detailOrder, setDetailOrder] = useState<number[] | null>(null);
  const openDetail = (rowId: number, order?: number[]) => {
    setDetailRowId(rowId);
    setDetailOrder(order ?? null);
  };
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  // The filter panel starts collapsed so the data leads; collapsing hides the controls, never
  // clears them — typed values and the applied filtering persist until a reload resets the page.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Compact chrome hides the description until the info toggle opens it.
  const [infoOpen, setInfoOpen] = useState(false);

  // Fields holding a value, counted so the collapsed header says a hidden filter is narrowing the
  // data; conditionally hidden params don't count — their values never reach the run.
  const activeFilterCount = visibleParams(promptParams, fields).filter((p) => filterIsSet(p, fields[p.name])).length;

  const query = useInfiniteQuery({
    queryKey: [
      "formula-run",
      bdbId,
      formula.id,
      committedParams,
      runCount,
      calendarWindow,
    ],
    queryFn: ({ pageParam }) => {
      const params = {
        ...(committedParams ?? {}),
        ...windowRunParams(formula, calendarWindow),
      };
      if (pageParam != null) {
        params.cursor = pageParam;
      }
      return runFormula(bdbId, formula.id, { params });
    },
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) =>
      last.pagination?.has_more
        ? (last.pagination.next_cursor ?? undefined)
        : undefined,
    enabled: isView && committedParams !== null,
    // The global retry would replay a timed-out run, doubling the wait before its message shows, and a result
    // over the row cap fails the same way every time.
    retry: (failureCount, error) =>
      failureCount < 1 &&
      !(error instanceof ApiError && (error.status === 504 || error.status === 413)),
  });

  function runWith(values: Record<string, ParamFieldValue>) {
    const next = filterQuery(promptParams, values);
    setSelected(new Set());
    // Both changes have to show at the same time. The router applies a URL change as a transition, so the count is
    // changed in one too: applied first, it would run the view again with the filters of the previous Run.
    startTransition(() => {
      setLastRun((last) => ({ filters: next, count: last.count + 1 }));
      onFilter?.(next);
    });
  }

  function handleRun() {
    runWith(fields);
    // In the compact layout the chips summarise the filters, so the form folds away once they apply.
    if (compact) setFiltersOpen(false);
  }

  // Clears one filter from its chip and runs at once, without opening the form.
  function clearFilter(name: string) {
    const next = { ...fields, [name]: emptyParamField };
    setFields(next);
    runWith(next);
  }

  const pages = query.data?.pages ?? [];
  const columns = pages[0]?.columns ?? [];
  const rows = pages.flatMap((page) => page.rows);
  const errorMessage =
    query.error instanceof Error ? query.error.message : null;

  const rowIdColumn = columns.findIndex((c) => c.name === "rowid");

  // The opened row's record is edited through this view's edit action, from the row as loaded here.
  const editAction = canWrite === true ? attached.find((f) => f.id === formula.display?.slots?.edit) : undefined;
  const detailIndex = rows.findIndex((row) => row[rowIdColumn]?.value === detailRowId);
  const detailRow = detailIndex === -1 ? undefined : rows[detailIndex];
  // A row gone from a fresh load (deleted from its details, say) takes its details with it. A row that was never among
  // the loaded ones stays open: a link can open one from a later page, or from days a calendar doesn't show.
  const loadedDetailRowId = useRef<number | null>(null);
  const detailRowGone = detailRowId !== null && !detailRow && query.isSuccess && !query.isFetching;
  useEffect(() => {
    if (detailRow) loadedDetailRowId.current = detailRowId;
    else if (detailRowGone && loadedDetailRowId.current === detailRowId) onOpenRow?.(null);
  }, [detailRow, detailRowGone, detailRowId, onOpenRow]);
  const detailStep = (by: number) => {
    if (detailOrder && detailRowId !== null && detailOrder.includes(detailRowId)) {
      const next = detailOrder[detailOrder.indexOf(detailRowId) + by];
      return next === undefined ? null : () => setDetailRowId(next);
    }
    const next = rows[detailIndex + by];
    return detailIndex === -1 || !next ? null : () => setDetailRowId(Number(next[rowIdColumn]?.value));
  };
  const detailEdit: RecordEdit | undefined =
    editAction && detailRowId !== null
      ? {
          viewId: formula.id,
          action: editAction,
          rowValues: detailRow
            ? Object.fromEntries(columns.map((c, i) => [c.name, detailRow[i]?.value ?? null]))
            : null,
        }
      : undefined;

  // A styled rendering (checklist / cards) activates when the display config's columns are still
  // present in the result; a drifted config (e.g. the SQL lost the title column) degrades to the
  // table with a notice rather than erroring.
  const display = formula.display;
  const styledMode =
    display?.mode === "checklist" ||
    display?.mode === "cards" ||
    display?.mode === "board" ||
    display?.mode === "calendar"
      ? display.mode
      : null;
  const modeColumnsOk =
    styledMode != null &&
    columns.some((c) => c.name === roleColumn(display, "title")) &&
    (styledMode === "checklist"
      ? !roleColumn(display, "check") ||
        columns.some((c) => c.name === roleColumn(display, "check"))
      : !roleColumn(display, "body") ||
        columns.some((c) => c.name === roleColumn(display, "body"))) &&
    (styledMode !== "board" ||
      columns.some((c) => c.name === roleColumn(display, "group"))) &&
    (styledMode !== "calendar" ||
      columns.some((c) => c.name === roleColumn(display, "day")));
  const activeMode = modeColumnsOk ? styledMode : null;
  const modeDegraded =
    styledMode != null && columns.length > 0 && !modeColumnsOk;

  const selectable =
    isView &&
    activeMode == null &&
    rowIdColumn >= 0 &&
    bulkActions.length > 0 &&
    canWrite === true;
  // Row detail is a read: viewers get it too, so no canWrite gate (unlike selection actions).
  const clickable = isView && rowIdColumn >= 0 && detailView != null;
  const rowIds = selectable
    ? rows
        .map((r) => r[rowIdColumn]?.value)
        .filter((v): v is number => typeof v === "number")
    : [];
  // Rows can refresh underneath the selection (e.g. a reconnect refetch) and SQLite reuses rowids,
  // so only ticks whose row is currently rendered count — a stale id must never reach an action run.
  const rowIdSet = new Set(rowIds);
  const activeSelected = new Set(
    [...selected].filter((id) => rowIdSet.has(id)),
  );
  const allSelected =
    rowIds.length > 0 && rowIds.every((id) => activeSelected.has(id));

  function toggleRow(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) =>
      rowIds.every((id) => prev.has(id)) ? new Set() : new Set(rowIds),
    );
  }

  // Shared by both layouts. A view's description sits behind the info toggle (data leads, prose on
  // demand); an action keeps it inline — the sparse form's main context. The overflow menu carries
  // the row-level commands so buttons never crowd the header.
  const infoToggle =
    isView && formula.description ? (
      <button
        type="button"
        className={[styles.infoToggle, infoOpen ? styles.infoToggleActive : ""]
          .filter(Boolean)
          .join(" ")}
        aria-expanded={infoOpen}
        aria-label="About this formula"
        onClick={() => setInfoOpen((open) => !open)}
      >
        <Info size={16} aria-hidden="true" />
      </button>
    ) : null;
  // Lane-shaped modes can stack their lanes on a wide screen too, a per-view choice this browser
  // remembers, toggled from the header beside the other screen-level controls; below the breakpoint
  // stacking is forced, so the toggle would be a no-op and hides.
  const [laneLayout, setLaneLayout] = useLaneLayout(formula.id);
  const narrow = useMediaQuery(STACKED_BREAKPOINT_QUERY);
  const laneMode = activeMode === "board" || activeMode === "calendar";
  const layoutToggle =
    laneMode && !narrow ? (
      <button
        type="button"
        className={styles.infoToggle}
        aria-pressed={laneLayout === "stacked"}
        aria-label={
          laneLayout === "stacked" ? "Lanes side by side" : "Stack lanes"
        }
        title={laneLayout === "stacked" ? "Lanes side by side" : "Stack lanes"}
        onClick={() =>
          setLaneLayout(laneLayout === "stacked" ? "columns" : "stacked")
        }
      >
        {laneLayout === "stacked" ? (
          <Columns3 size={16} aria-hidden="true" />
        ) : (
          <Rows3 size={16} aria-hidden="true" />
        )}
      </button>
    ) : null;
  const { toast } = useToast();
  async function handleCopyLink() {
    if (await copyText(viewLink(window.location.href, formula, null))) toast("Link copied", "success");
    else toast("Couldn't copy the link", "error");
  }
  // The caller's items join the full layout's menu only: the compact one keeps to the formula's own actions.
  const menuActions = [
    ...(isView
      ? [
          { label: "Copy link", onSelect: () => void handleCopyLink() },
          { label: "Export CSV", onSelect: () => setExportDialogOpen(true) },
        ]
      : []),
    ...(compact ? [] : menuItems),
  ];
  const actionsMenu =
    menuActions.length > 0 ? <Menu aria-label="Formula actions" items={menuActions} /> : null;

  // Shared by both layouts: the full layout boxes it with the open filter panel, the compact one
  // seats it in the toolbar row so controls share a single line.
  const filtersToggle =
    isView && promptParams.length > 0 ? (
      <button
        type="button"
        className={styles.paramsToggle}
        aria-expanded={filtersOpen}
        onClick={() => setFiltersOpen((open) => !open)}
      >
        <span className={styles.paramsChevron} aria-hidden>
          {filtersOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </span>
        Filters
        {activeFilterCount > 0 && (
          <span className={styles.paramsCount}>{activeFilterCount}</span>
        )}
      </button>
    ) : null;

  return (
    <div className={[styles.view, inPanel ? styles.viewInPanel : ""].join(" ").trim()}>
      {compact ? (
        // The toolbar row is a view concern (filters, export, dense results); an action screen is a
        // sparse form whose description is its main context, so it renders no toolbar at all.
        isView && (
          <div className={styles.compactToolbar}>
            {promptParams.length > 0 && (
              <FilterChips
                bdbId={bdbId}
                params={visibleParams(promptParams, fields)}
                fields={fields}
                labelFor={columnPresentation(display).label}
                open={filtersOpen}
                onOpen={() => setFiltersOpen((open) => !open)}
                onClear={clearFilter}
              />
            )}
            <span className={styles.compactSpacer} />
            <div className={promptParams.length > 0 ? styles.chipLineEnd : styles.toolbarEnd}>
              {layoutToggle}
              {infoToggle}
              {actionsMenu}
            </div>
          </div>
        )
      ) : (
        <div className={styles.header}>
          <h3 className={styles.name}>{formulaTitle(formula)}</h3>
          <span className={styles.kindBadge}>
            <Badge variant={isView ? "default" : "editor"}>
              {formula.kind}
            </Badge>
          </span>
          <span className={styles.compactSpacer} />
          {layoutToggle}
          {infoToggle}
          {actionsMenu}
        </div>
      )}
      {!compact && annotation}
      {/* In a panel an action's description goes inside its form, under the run button's bar. */}
      {formula.description && (isView ? infoOpen : !inPanel) && (
        <p className={styles.description}>{formula.description}</p>
      )}

      {!isView ? (
        <FormulaActionRunner
          bdbId={bdbId}
          formula={formula}
          canWrite={canWrite}
          inPanel={inPanel}
          description={inPanel ? formula.description : undefined}
          onClose={onClose}
        />
      ) : (
        <>
          {/* The toggle lives in the compact toolbar row or in a slim row of its own; the boxed
              panel exists only while open, so a collapsed filter never costs an empty box. */}
          {promptParams.length > 0 && !compact && (
            <div className={styles.filtersRow}>{filtersToggle}</div>
          )}
          {promptParams.length > 0 && filtersOpen && (
            <div className={styles.params}>
              <FormulaParamForm
                bdbId={bdbId}
                params={promptParams}
                values={fields}
                seededSelects={defaultedSelects(promptParams)}
                booleanControl="switch"
                labelFor={columnPresentation(display).label}
                onChange={(name, value) =>
                  setFields((prev) => ({ ...prev, [name]: value }))
                }
              />
              <Button
                size="sm"
                className={styles.runButton}
                onClick={handleRun}
                loading={query.isLoading}
              >
                Run
              </Button>
            </div>
          )}

          {/* A view with a required filter runs only once it is filled, so say what it waits for. */}
          {committedParams === null && !filtersOpen && (
            <div className={styles.notice}>
              This view needs{" "}
              {listNames(
                visibleParams(promptParams, fields)
                  .filter((p) => !p.optional && p.type !== "boolean")
                  .map((p) => columnPresentation(display).label(p.name)),
              )}{" "}
              before it can show anything.{" "}
              <button type="button" className={styles.noticeLink} onClick={() => setFiltersOpen(true)}>
                Fill in the filters
              </button>
            </div>
          )}

          {errorMessage && <div className={styles.error}>{errorMessage}</div>}

          {query.isLoading && (
            <div className={styles.loadingRows} aria-label="Running…">
              <Skeleton className={styles.loadingRow} />
              <Skeleton className={styles.loadingRow} />
              <Skeleton className={styles.loadingRow} />
            </div>
          )}

          {query.data && (
            <div className={styles.results}>
              {modeDegraded && (
                <div className={styles.notice}>
                  This view's display config no longer matches its columns, so it shows as a
                  table.
                </div>
              )}

              {selectable && (
                <div className={styles.selectionBar}>
                  <label className={styles.selectAll}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                    />
                    {activeSelected.size > 0
                      ? `${activeSelected.size} selected`
                      : query.hasNextPage
                        ? "Select all loaded"
                        : "Select all"}
                  </label>
                  <FormulaSelectionActions
                    bdbId={bdbId}
                    actions={bulkActions}
                    selectedIds={[...activeSelected]}
                    onRan={() => setSelected(new Set())}
                  />
                </div>
              )}

              {activeMode === "checklist" ? (
                <FormulaChecklistView
                  bdbId={bdbId}
                  formula={formula}
                  columns={columns}
                  rows={rows}
                  rowIdColumn={rowIdColumn}
                  attached={attached}
                  canWrite={canWrite === true}
                  hasDetail={detailView != null}
                  onOpenDetail={openDetail}
                  reorderDisabled={activeFilterCount > 0}
                />
              ) : activeMode === "cards" ? (
                <FormulaCardsView
                  bdbId={bdbId}
                  formula={formula}
                  columns={columns}
                  rows={rows}
                  rowIdColumn={rowIdColumn}
                  attached={attached}
                  canWrite={canWrite === true}
                  hasDetail={detailView != null}
                  onOpenDetail={openDetail}
                  reorderDisabled={activeFilterCount > 0}
                />
              ) : activeMode === "board" ? (
                <FormulaBoardView
                  bdbId={bdbId}
                  formula={formula}
                  columns={columns}
                  rows={rows}
                  rowIdColumn={rowIdColumn}
                  attached={attached}
                  canWrite={canWrite === true}
                  hasDetail={detailView != null}
                  onOpenDetail={openDetail}
                  reorderDisabled={
                    activeFilterCount > 0 || query.hasNextPage === true
                  }
                  layout={laneLayout}
                />
              ) : activeMode === "calendar" ? (
                <FormulaCalendarView
                  bdbId={bdbId}
                  formula={formula}
                  columns={columns}
                  rows={rows}
                  rowIdColumn={rowIdColumn}
                  attached={attached}
                  canWrite={canWrite === true}
                  hasDetail={detailView != null}
                  onOpenDetail={openDetail}
                  reorderDisabled={activeFilterCount > 0}
                  window={calendarWindow}
                  onWindowChange={moveCalendar}
                  layout={laneLayout}
                />
              ) : display?.mode === "table" ? (
                <FormulaTableView
                  bdbId={bdbId}
                  formula={formula}
                  columns={columns}
                  rows={rows}
                  loadedAt={query.dataUpdatedAt}
                  rowIdColumn={rowIdColumn}
                  attached={attached}
                  canWrite={canWrite === true}
                  hasDetail={detailView != null}
                  onOpenDetail={openDetail}
                  selection={
                    selectable
                      ? {
                          rowIdColumn,
                          selected: activeSelected,
                          onToggle: toggleRow,
                        }
                      : undefined
                  }
                />
              ) : (
                // A NULL display or a degraded checklist/cards config: the bare grid, with only
                // the detail slot's row click (a drifted config keeps its detail reachable).
                <QueryResultTable
                  result={{ columns, rows, affected_row_count: 0 }}
                  emptyMessage="No rows match."
                  hideRowIdColumn
                  presentation={columnPresentation(display)}
                  rowClick={
                    clickable
                      ? { rowIdColumn, onOpen: openDetail }
                      : undefined
                  }
                />
              )}

              {/* Compact chrome drops the counter as reading matter; it stays while more rows are
                  loadable, where it gives "Load more" its meaning. */}
              {(!compact || query.hasNextPage) && (
                <div className={styles.resultsFooter}>
                  <span className={styles.rowCount}>
                    {rows.length} row{rows.length === 1 ? "" : "s"}
                    {query.hasNextPage ? " so far" : ""}
                  </span>
                  {query.hasNextPage && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => query.fetchNextPage()}
                      loading={query.isFetchingNextPage}
                    >
                      Load more
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Outside the results: a linked row opens while they load, or when they can't. */}
          {detailView && (
            <FormulaRowDetail
              bdbId={bdbId}
              formula={detailView}
              rowId={detailRowId}
              onClose={() => setDetailRowId(null)}
              canWrite={canWrite}
              edit={detailEdit}
              row={
                detailRow
                  ? { view: formula, attached, columns, values: detailRow, loadedAt: query.dataUpdatedAt }
                  : undefined
              }
              onPrev={detailStep(-1)}
              onNext={detailStep(1)}
              link={detailRowId === null ? undefined : viewLink(window.location.href, formula, detailRowId)}
            />
          )}
        </>
      )}

      {isView && (
        <ExportFormulaDialog
          bdbId={bdbId}
          formula={formula}
          params={buildExportParams(promptParams, fields)}
          open={exportDialogOpen}
          onClose={() => setExportDialogOpen(false)}
        />
      )}
    </div>
  );
}

/** Joins names into an English list: "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "a filter";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
