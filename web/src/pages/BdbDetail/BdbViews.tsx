/** A bdb's formulas as a page: each view is a tab, with its display mode's icon, and the selected one runs below. The
 *  Actions button lists the view's add, then the bdb's top-level actions, each opening in a dialog, and, for the owner,
 *  adds the selected view to a Data API key. Hidden formulas show only when showHidden is set, for members who can
 *  write formulas. */

import { useCallback, useMemo, useState } from "react";
import { bdbCanWrite } from "../../api/bdbs";
import type { Formula } from "../../api/formulas";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Dialog, PanelBar } from "../../components/Dialog";
import { EmptyState } from "../../components/EmptyState";
import { FormulaView } from "../../components/Formula";
import { AddOpenerContext } from "../../components/Formula/addOpener";
import {
  formulaTitle,
  topLevelFormulas,
} from "../../components/Formula/selectors";
import {
  CalendarDays,
  ChevronDown,
  KeyRound,
  LayoutGrid,
  ListTodo,
  Plus,
  SquareKanban,
  Table2,
  Zap,
} from "../../components/icons";
import { Menu, type MenuItem } from "../../components/Menu";
import { Select } from "../../components/Select";
import { SkeletonRows } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { useBdb } from "../../hooks/useBdb";
import {
  useAddDataAPIKeyFormula,
  useDataAPIKeys,
} from "../../hooks/useDataAPIKeys";
import { useFormulas } from "../../hooks/useFormulas";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { splitTabs } from "../../utils/viewTabs";
import styles from "./BdbViews.module.css";

/** How many view tabs show before the rest go behind More. A phone gets a single view picker instead of tabs. */
const VISIBLE_TABS = 6;

/** Draws a view's display mode as an icon; a view with no display config shows as a table. */
function ModeIcon({ view, className }: { view: Formula; className?: string }) {
  const props = { size: 15, "aria-hidden": true, className };
  switch (view.display?.mode) {
    case "checklist":
      return <ListTodo {...props} />;
    case "cards":
      return <LayoutGrid {...props} />;
    case "board":
      return <SquareKanban {...props} />;
    case "calendar":
      return <CalendarDays {...props} />;
    default:
      return <Table2 {...props} />;
  }
}

interface BdbViewsProps {
  bdbId: string;
  /** The view to show, by ID; the first view when it is unset or names no view. */
  viewId: string | null;
  onSelectView: (id: string) => void;
  /** The filters the view runs with, and the day whose range a calendar shows, as FormulaView takes them. */
  filters: string;
  day: string | null;
  onFilter: (viewId: string, filters: string) => void;
  onDay: (viewId: string, day: string | null) => void;
  /** The rowid of the row whose details are open in the view; null when none are. */
  openRowId: number | null;
  /** Opens the details of a row of the view viewId, or closes them with null. */
  onOpenRow: (viewId: string, rowId: number | null) => void;
  showHidden: boolean;
}

export function BdbViews({
  bdbId,
  viewId,
  onSelectView,
  filters,
  day,
  onFilter,
  onDay,
  openRowId,
  onOpenRow,
  showHidden,
}: BdbViewsProps) {
  const { data: formulas, isLoading, error } = useFormulas(bdbId);
  const { data: bdb } = useBdb(bdbId);
  const isOwner = bdb?.my_role === "owner" && !bdb.deleted_at;
  const { data: keys = [] } = useDataAPIKeys(isOwner ? bdbId : undefined);
  const addToKey = useAddDataAPIKeyFormula();
  const { toast } = useToast();
  const phone = useMediaQuery("(max-width: 768px)");
  const [openAction, setOpenAction] = useState<Formula | null>(null);
  const [addToKeyOpen, setAddToKeyOpen] = useState(false);
  const [keyToAddTo, setKeyToAddTo] = useState("");
  // The shown view hands over the opener of its add dialog, for the Actions menu.
  const [openAdd, setOpenAdd] = useState<(() => void) | null>(null);
  const registerAddOpener = useCallback(
    (open: (() => void) | null) => setOpenAdd(() => open),
    [],
  );

  const topLevel = useMemo(() => topLevelFormulas(formulas ?? []), [formulas]);
  // The server already omits hidden formulas for viewers; showHidden only matters for writers.
  const shown = showHidden ? topLevel : topLevel.filter((f) => !f.hidden);
  const views = shown.filter((f) => f.kind === "view");
  const actions = shown.filter((f) => f.kind !== "view");
  const selected = views.find((f) => f.id === viewId) ?? views[0] ?? null;
  // The filters, the day and the row belong to the view asked for, not to the first one shown in place of a view that is
  // gone.
  const asked = viewId === null || viewId === selected?.id;
  const addRef = selected?.display?.slots?.add;
  const addAction =
    bdb && bdbCanWrite(bdb) && addRef
      ? (formulas ?? []).find((f) => f.id === addRef)
      : undefined;
  const keysOn = selected
    ? keys.filter((k) => k.formula_ids.includes(selected.id))
    : [];
  const keysOff = selected
    ? keys.filter((k) => !k.formula_ids.includes(selected.id))
    : [];

  if (isLoading) return <SkeletonRows />;
  if (error) {
    return (
      <p className={styles.error}>
        {error instanceof Error ? error.message : "Failed to load formulas"}
      </p>
    );
  }
  if (topLevel.length === 0) {
    return (
      <EmptyState
        icon={SquareKanban}
        title="No formulas yet."
        hint="Ask your assistant to create one for this bdb."
      />
    );
  }

  const { tabs, overflow } = splitTabs(views, selected, VISIBLE_TABS);

  const actionItems: MenuItem[] = [
    ...(addAction
      ? [
          {
            label: (
              <span className={styles.addItem}>
                <Plus size={16} aria-hidden="true" />
                {formulaTitle(addAction)}
              </span>
            ),
            onSelect: () => openAdd?.(),
          },
        ]
      : []),
    ...actions.map((action, i) => ({
      label: (
        <span className={styles.actionItem}>
          <span className={styles.actionName}>
            {formulaTitle(action)}
            {action.hidden && <Badge variant="viewer">hidden</Badge>}
          </span>
          {action.description && (
            <span className={styles.actionDescription}>
              {action.description}
            </span>
          )}
        </span>
      ),
      onSelect: () => setOpenAction(action),
      separatorBefore: i === 0 && !!addAction,
    })),
    ...(isOwner && selected
      ? [
          {
            label: "Add this view to a Data API key…",
            onSelect: () => {
              setKeyToAddTo(keysOff[0]?.id ?? "");
              setAddToKeyOpen(true);
            },
            separatorBefore: actions.length > 0 || !!addAction,
          },
        ]
      : []),
  ];

  function handleAddToKey() {
    const key = keysOff.find((k) => k.id === keyToAddTo);
    if (!selected || !key) return;
    addToKey.mutate(
      { bdbId, keyId: key.id, formulaId: selected.id },
      {
        onSuccess: () => {
          toast(`${key.name} now runs ${formulaTitle(selected)}`, "success");
          setAddToKeyOpen(false);
        },
        onError: (err) =>
          toast(
            err instanceof Error ? err.message : "Failed to add it to the key",
            "error",
          ),
      },
    );
  }

  return (
    <div className={styles.views}>
      <div className={styles.bar}>
        {phone ? (
          <div className={styles.picker}>
            {selected ? (
              <Menu
                aria-label="Pick a view"
                align="left"
                label={<ViewName view={selected} chevron />}
                items={views.map((view) => ({
                  label: <ViewName view={view} />,
                  onSelect: () => onSelectView(view.id),
                }))}
              />
            ) : null}
          </div>
        ) : (
          <div role="tablist" aria-label="Views" className={styles.tabs}>
            {tabs.map((view) => {
              const active = view.id === selected?.id;
              return (
                <button
                  key={view.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={[styles.tab, active ? styles.tabActive : ""].join(
                    " ",
                  )}
                  onClick={() => onSelectView(view.id)}
                  title={formulaTitle(view)}
                >
                  <ModeIcon view={view} />
                  <span className={styles.tabLabel}>{formulaTitle(view)}</span>
                  {view.hidden && <Badge variant="viewer">hidden</Badge>}
                </button>
              );
            })}
          </div>
        )}
        {!phone && overflow.length > 0 && (
          <span className={styles.moreWrap}>
            <Menu
              aria-label="More views"
              label={
                <span className={styles.more}>
                  More <ChevronDown size={14} aria-hidden="true" />
                </span>
              }
              items={overflow.map((view) => ({
                label: <ViewName view={view} />,
                onSelect: () => onSelectView(view.id),
              }))}
            />
          </span>
        )}
        {actionItems.length > 0 && (
          <div className={styles.actions}>
            <Menu
              aria-label="Actions"
              label={
                <span className={styles.actionsLabel}>
                  <Zap size={15} aria-hidden="true" />
                  <span className={styles.actionsText}>Actions</span>
                </span>
              }
              items={actionItems}
            />
          </div>
        )}
      </div>

      {keysOn.length > 0 && (
        <p className={styles.keys}>
          <KeyRound size={14} aria-hidden="true" />
          <span>
            Apps run this view with the Data API{" "}
            {keysOn.length === 1 ? "key" : "keys"}{" "}
            {keysOn.map((k) => k.name).join(", ")}
          </span>
        </p>
      )}

      {selected ? (
        <AddOpenerContext.Provider value={registerAddOpener}>
          <FormulaView
            key={selected.id}
            bdbId={bdbId}
            formula={selected}
            chrome="compact"
            filters={asked ? filters : ""}
            onFilter={(next) => onFilter(selected.id, next)}
            day={asked ? day : null}
            onDay={(next) => onDay(selected.id, next)}
            openRowId={asked ? openRowId : null}
            onOpenRow={(rowId) => onOpenRow(selected.id, rowId)}
          />
        </AddOpenerContext.Provider>
      ) : (
        <p className={styles.noViews}>
          This bdb has no views yet: its formulas are actions, under Actions.
        </p>
      )}

      <Dialog
        open={openAction !== null}
        onClose={() => setOpenAction(null)}
        title={openAction ? formulaTitle(openAction) : ""}
        side
      >
        {openAction && (
          <FormulaView
            key={openAction.id}
            bdbId={bdbId}
            formula={openAction}
            chrome="compact"
            inPanel
            onClose={() => setOpenAction(null)}
          />
        )}
      </Dialog>

      <Dialog
        open={addToKeyOpen}
        onClose={() => setAddToKeyOpen(false)}
        title={`Add ${selected ? formulaTitle(selected) : ""} to a Data API key`}
        side
      >
        <PanelBar>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setAddToKeyOpen(false)}
          >
            {keysOff.length === 0 ? "Close" : "Cancel"}
          </Button>
          {keysOff.length > 0 && (
            <Button
              size="sm"
              onClick={handleAddToKey}
              loading={addToKey.isPending}
            >
              Add
            </Button>
          )}
        </PanelBar>
        <div className={styles.dialogBody}>
          {keys.length === 0 ? (
            <p className={styles.hint}>
              No Data API keys yet: create one from Share.
            </p>
          ) : keysOff.length === 0 ? (
            <p className={styles.hint}>
              Every Data API key of this bdb already runs it.
            </p>
          ) : (
            <>
              <Select
                label="Key"
                options={keysOff.map((k) => ({ value: k.id, label: k.name }))}
                value={keyToAddTo}
                onChange={(e) => setKeyToAddTo(e.target.value)}
              />
              <p className={styles.hint}>
                The app using the key can run it from its next call.
              </p>
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}

/** A view's mode icon and title, with its hidden badge, and a chevron when it opens the phone's view picker. */
function ViewName({
  view,
  chevron = false,
}: {
  view: Formula;
  chevron?: boolean;
}) {
  return (
    <span className={styles.viewName}>
      <ModeIcon view={view} className={styles.viewIcon} />
      <span className={styles.viewNameText}>{formulaTitle(view)}</span>
      {view.hidden && <Badge variant="viewer">hidden</Badge>}
      {chevron && (
        <ChevronDown size={14} aria-hidden="true" className={styles.viewIcon} />
      )}
    </span>
  );
}
