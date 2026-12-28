/** Bdb detail page: its views, and its other parts opened from the header: changes, access, tables and skills. */

import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Button } from "../../components/Button";
import { ExportBdbDialog } from "../../components/Export";
import { Menu } from "../../components/Menu";
import { useToast } from "../../components/Toast";
import { Skeleton, SkeletonRows } from "../../components/Skeleton";
import { ChevronLeft, History, UserPlus } from "../../components/icons";
import { bdbCanWrite } from "../../api/bdbs";
import { useBdb } from "../../hooks/useBdb";
import { parseRowId, readFilters, writeFilters } from "../../utils/rowLink";
import { useFormulas } from "../../hooks/useFormulas";
import { BdbTile } from "../../components/BdbTile";
import { topLevelFormulas } from "../../components/Formula/selectors";
import { bdbTileText } from "../../utils/bdbTile";
import { useRecordBdbVisit, useRestoreBdb } from "../../hooks/useBdbMutations";
import { formatPurgeDate } from "../../utils/date";
import { AccessSection } from "./AccessSection";
import { ChangesTab } from "./ChangesTab";
import { DeleteBdbModal } from "./DeleteBdbModal";
import { EditBdbModal } from "./EditBdbModal";
import { BdbViews } from "./BdbViews";
import { SkillsTab } from "./SkillsTab";
import { TablesSection } from "./TablesSection";
import { bdbOwnerAttribution } from "../../utils/bdbDisplay";
import styles from "./BdbDetail.module.css";

/** What the page shows below its header: the views, or one of the bdb's other parts, picked from the header. */
type Section = "views" | "tables" | "skills" | "access" | "changes";

interface UpdateOptions {
  /** The view's filters, as a query string; empty clears them. */
  filters?: string;
  replace?: boolean;
}

const SECTIONS: Section[] = ["views", "tables", "skills", "access", "changes"];

export function BdbDetail() {
  const { id } = useParams<{ id: string }>();

  // The URL holds what the page shows, so a link or a reload opens it again: ?section= one of the bdb's parts (the views
  // when absent), ?view= the selected view, ?p.<name>= each of its filters, ?day= the days its calendar shows, ?row= the
  // row whose details are open in it, ?hidden=1 hidden formulas shown, and ?table= one table on the Tables part.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedTable = searchParams.get("table");
  const sectionParam = searchParams.get("section") as Section | null;
  const section: Section = linkedTable ? "tables" : sectionParam && SECTIONS.includes(sectionParam) ? sectionParam : "views";
  const showHidden = searchParams.get("hidden") === "1";

  // Sets or clears URL parameters, and the view's filters when given, keeping the others. With replace, the browser's
  // Back skips the change.
  function updateParams(changes: Record<string, string | null>, { filters, replace = false }: UpdateOptions = {}) {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      if (filters !== undefined) writeFilters(next, filters);
      return next;
    }, { replace });
  }

  function openSection(next: Section) {
    updateParams({ section: next === "views" ? null : next, table: null, day: null, row: null }, { filters: "" });
  }

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const { toast } = useToast();
  const { data: bdb, isLoading, error } = useBdb(id);

  // Records a visit once the bdb has loaded, which also proves the caller can open it; the server skips repeats
  // within a minute, so a reload or a quick back-and-forth doesn't write.
  const { mutate: recordVisit } = useRecordBdbVisit();
  const loadedId = bdb?.id;
  useEffect(() => {
    if (loadedId) recordVisit(loadedId);
  }, [loadedId, recordVisit]);

  const { data: formulas = [] } = useFormulas(id);
  const hiddenCount = topLevelFormulas(formulas).filter((f) => f.hidden).length;

  const isOwner = bdb?.my_role === "owner";
  const isSoftDeleted = Boolean(bdb?.deleted_at);
  const canManage = isOwner && !isSoftDeleted;
  const restoreMutation = useRestoreBdb();

  function handleRestore() {
    if (!id) return;
    restoreMutation.mutate(id, {
      onSuccess: () => toast("bdb restored.", "success"),
      onError: (err) => toast(err instanceof Error ? err.message : "Failed to restore bdb", "error"),
    });
  }

  if (isLoading) {
    return (
      <div>
        <PhoneBack />
        <Skeleton className={styles.skeletonTitle} />
        <SkeletonRows />
      </div>
    );
  }

  if (error || !bdb) {
    return (
      <div>
        <PhoneBack />
        <p className={styles.error}>{error instanceof Error ? error.message : "bdb not found"}</p>
      </div>
    );
  }

  return (
    <div>
      {isSoftDeleted && (
        <div className={styles.softDeleteBanner} role="status">
          <span className={styles.softDeleteBannerText}>
            This bdb is scheduled for deletion on {formatPurgeDate(bdb.purge_at)}. Restore to keep it.
          </span>
          {isOwner && (
            <Button
              size="sm"
              variant="secondary"
              onClick={handleRestore}
              loading={restoreMutation.isPending}
            >
              Restore
            </Button>
          )}
        </div>
      )}
      <div className={styles.header}>
        <BdbTile id={bdb.id} name={bdb.name} size={40} />
        <h1 className={styles.title}>{bdbTileText(bdb.name).label}</h1>
        {bdbOwnerAttribution(bdb) && (
          <span className={styles.ownerAttribution}>
            by {bdbOwnerAttribution(bdb)}, {bdb.my_role}
          </span>
        )}
        <div className={styles.headerActions}>
          <PhoneBack onViews={section === "views" ? undefined : () => openSection("views")} />
          {bdbCanWrite(bdb) && (
            <button
              type="button"
              className={[styles.headerButton, section === "changes" ? styles.headerButtonOn : ""].join(" ")}
              onClick={() => openSection(section === "changes" ? "views" : "changes")}
              aria-label="Changes"
              aria-pressed={section === "changes"}
              title="Changes"
            >
              <History size={17} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className={[styles.headerButton, styles.shareButton, section === "access" ? styles.headerButtonOn : ""].join(
              " ",
            )}
            onClick={() => openSection(section === "access" ? "views" : "access")}
            aria-pressed={section === "access"}
          >
            <UserPlus size={16} aria-hidden="true" />
            Share
          </button>
          <Menu
            aria-label="bdb menu"
            title={bdbTileText(bdb.name).label}
            items={[
              { label: "Tables", onSelect: () => openSection("tables") },
              { label: "Skills", onSelect: () => openSection("skills") },
              ...(bdbCanWrite(bdb) && hiddenCount > 0
                ? [
                    {
                      label: showHidden ? "Hide hidden formulas" : `Show hidden formulas (${hiddenCount})`,
                      onSelect: () => updateParams({ hidden: showHidden ? null : "1", section: null }),
                    },
                  ]
                : []),
              ...(canManage
                ? [
                    { label: "Export…", onSelect: () => setExportDialogOpen(true), separatorBefore: true },
                    { label: "Edit name and description…", onSelect: () => setEditDialogOpen(true) },
                    { label: "Delete bdb…", onSelect: () => setDeleteDialogOpen(true), destructive: true },
                  ]
                : []),
            ]}
          />
        </div>
      </div>
      {bdb.description ? (
        <p className={styles.description} title={bdb.description}>
          {bdb.description}
        </p>
      ) : (
        canManage && (
          <button
            type="button"
            className={styles.addDescription}
            onClick={() => setEditDialogOpen(true)}
          >
            Add a description…
          </button>
        )
      )}

      {section !== "views" && (
        <div className={styles.sectionBar}>
          {/* Each part carries its own heading below, so the bar only leads back. */}
          <button type="button" className={styles.backToViews} onClick={() => openSection("views")}>
            <ChevronLeft size={16} aria-hidden="true" />
            Views
          </button>
        </div>
      )}

      <div className={styles.sections}>
        {section === "access" && <AccessSection bdb={bdb} canManage={canManage} />}

        {section === "tables" && id && (
          <TablesSection
            bdbId={id}
            tableName={linkedTable}
            onOpenTable={(name) => updateParams({ section: "tables", table: name })}
          />
        )}

        {section === "views" && id && (
          <BdbViews
            bdbId={id}
            viewId={searchParams.get("view")}
            onSelectView={(viewId) => updateParams({ view: viewId, day: null, row: null }, { filters: "" })}
            filters={readFilters(searchParams)}
            day={searchParams.get("day")}
            onFilter={(viewId, filters) => updateParams({ view: viewId }, { filters, replace: true })}
            onDay={(viewId, day) => updateParams({ view: viewId, day }, { replace: true })}
            openRowId={parseRowId(searchParams.get("row"))}
            onOpenRow={(viewId, rowId) =>
              updateParams({ view: viewId, row: rowId === null ? null : String(rowId) }, { replace: true })
            }
            showHidden={showHidden}
          />
        )}

        {section === "changes" && id && bdbCanWrite(bdb) && <ChangesTab bdbId={id} members={bdb.members} />}

        {section === "skills" && id && (
          <SkillsTab
            bdbId={id}
            canEdit={bdbCanWrite(bdb)}
          />
        )}
      </div>

      {canManage && (
        <DeleteBdbModal
          bdb={bdb}
          open={deleteDialogOpen}
          onClose={() => setDeleteDialogOpen(false)}
        />
      )}

      {canManage && (
        <EditBdbModal
          bdb={bdb}
          open={editDialogOpen}
          onClose={() => setEditDialogOpen(false)}
        />
      )}

      {canManage && id && (
        <ExportBdbDialog
          bdbId={id}
          bdbName={bdb.name}
          open={exportDialogOpen}
          onClose={() => setExportDialogOpen(false)}
        />
      )}
    </div>
  );
}

/** On a phone, where the top bar leaves its place to this page's buttons, leads back: to the views from one of the
 *  bdb's other parts, to Home otherwise. */
function PhoneBack({ onViews }: { onViews?: () => void }) {
  if (onViews) {
    return (
      <button type="button" className={styles.phoneBack} onClick={onViews}>
        <ChevronLeft size={20} aria-hidden="true" />
        Views
      </button>
    );
  }
  return (
    <Link to="/bdbs" className={styles.phoneBack}>
      <ChevronLeft size={20} aria-hidden="true" />
      Home
    </Link>
  );
}
