/** Bdb detail page: its formulas, tables and skills, and its Access tab with the members, the invites and, for the
 *  owner, the Data API keys. */

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Dialog, PanelBar } from "../../components/Dialog";
import { ExportBdbDialog } from "../../components/Export";
import { Menu } from "../../components/Menu";
import { Select } from "../../components/Select";
import { Table } from "../../components/Table";
import { useToast } from "../../components/Toast";
import { EmptyState } from "../../components/EmptyState";
import { SchemaList } from "../../components/SchemaList";
import { Skeleton, SkeletonRows } from "../../components/Skeleton";
import { ChevronLeft, History, Table2, UserPlus, X } from "../../components/icons";
import { TruncatedCell } from "../../components/TruncatedCell/TruncatedCell";
import { bdbCanWrite } from "../../api/bdbs";
import { useBdb } from "../../hooks/useBdb";
import { useFormulas } from "../../hooks/useFormulas";
import { BdbTile } from "../../components/BdbTile";
import { topLevelFormulas } from "../../components/Formula/selectors";
import { bdbTileText } from "../../utils/bdbTile";
import { useBdbInvites } from "../../hooks/useInvites";
import { useCreateInvite, useRevokeInvite } from "../../hooks/useInviteMutations";
import { useRecordBdbVisit, useRestoreBdb, useUpdateMemberRole, useRemoveMember } from "../../hooks/useBdbMutations";
import { useTables, useTableSchema, useTableData } from "../../hooks/useTables";
import { formatCellValue, isNullValue } from "../../utils/cellValue";
import { formatPurgeDate } from "../../utils/date";
import { ChangesTab } from "./ChangesTab";
import { DataAPIKeysSection } from "./DataAPIKeysSection";
import { DeleteBdbModal } from "./DeleteBdbModal";
import { EditBdbModal } from "./EditBdbModal";
import { BdbViews } from "./BdbViews";
import { SkillsTab } from "./SkillsTab";
import { bdbOwnerAttribution, roleBadgeVariant } from "../../utils/bdbDisplay";
import styles from "./BdbDetail.module.css";

function formatExpiration(expiresAt: string): string {
  const now = new Date();
  const expires = new Date(expiresAt);
  const diffMs = expires.getTime() - now.getTime();

  if (diffMs <= 0) return "expired";

  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  if (hours < 1) return "expires in <1h";
  if (hours < 24) return `expires in ${hours}h`;
  const days = Math.floor(hours / 24);
  return `expires in ${days}d`;
}

/** What the page shows below its header: the views, or one of the bdb's other parts, picked from the header. */
type Section = "views" | "tables" | "skills" | "access" | "changes";

const SECTIONS: Section[] = ["views", "tables", "skills", "access", "changes"];

export function BdbDetail() {
  const { id } = useParams<{ id: string }>();
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [rowQuery, setRowQuery] = useState("");
  const [rowLimit, setRowLimit] = useState(50);

  // Picks a table and resets the per-table view state alongside it.
  function selectTable(name: string | null) {
    setSelectedTable(name);
    setRowQuery("");
    setRowLimit(50);
  }

  // A bdb switch invalidates the table selection — without this, the previous bdb's table panel
  // lingers next to the new bdb's table list. Adjusted during render so the stale panel never paints.
  const [lastBdbId, setLastBdbId] = useState(id);
  if (id !== lastBdbId) {
    setLastBdbId(id);
    selectTable(null);
  }

  // The URL holds what the page shows, so a link or a reload opens it again: ?section= one of the bdb's parts (the views
  // when absent), ?view= the selected view, ?hidden=1 hidden formulas shown, and ?table= one table on the Tables part.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedTable = searchParams.get("table");
  const sectionParam = searchParams.get("section") as Section | null;
  const section: Section = linkedTable ? "tables" : sectionParam && SECTIONS.includes(sectionParam) ? sectionParam : "views";
  const showHidden = searchParams.get("hidden") === "1";

  // Sets or clears URL parameters, keeping the others.
  function updateParams(changes: Record<string, string | null>) {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    });
  }

  function openSection(next: Section) {
    updateParams({ section: next === "views" ? null : next, table: null });
  }

  // A ?table= link opens that table. Read during render, as above, so the part and the table switch in the same paint.
  const [lastLinkedTable, setLastLinkedTable] = useState<string | null>(null);
  if (linkedTable !== lastLinkedTable) {
    setLastLinkedTable(linkedTable);
    if (linkedTable) selectTable(linkedTable);
  }
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState("editor");
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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
  const { data: tables = [], isLoading: tablesLoading } = useTables(id);
  const { data: tableSchema } = useTableSchema(id, selectedTable);
  const { data: tableData } = useTableData(id, selectedTable, rowLimit);

  const { data: formulas = [] } = useFormulas(id);
  const hiddenCount = topLevelFormulas(formulas).filter((f) => f.hidden).length;

  const isOwner = bdb?.my_role === "owner";
  const isSoftDeleted = Boolean(bdb?.deleted_at);
  const canManage = isOwner && !isSoftDeleted;
  const { data: invites = [] } = useBdbInvites(isOwner ? id : undefined);

  const createInviteMutation = useCreateInvite();
  const revokeInviteMutation = useRevokeInvite();
  const updateRoleMutation = useUpdateMemberRole();
  const removeMemberMutation = useRemoveMember();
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
        <Skeleton className={styles.skeletonTitle} />
        <SkeletonRows />
      </div>
    );
  }

  if (error || !bdb) {
    return <p className={styles.error}>{error instanceof Error ? error.message : "bdb not found"}</p>;
  }

  function handleGenerateInvite() {
    if (!id) return;
    createInviteMutation.mutate(
      { bdbId: id, data: { role: inviteRole } },
      {
        onSuccess: (invite) => {
          setGeneratedInviteUrl(invite.invite_url);
        },
        onError: (err) => {
          toast(err instanceof Error ? err.message : "Failed to create invite", "error");
        },
      },
    );
  }

  function handleCopyLink() {
    if (!generatedInviteUrl) return;
    navigator.clipboard.writeText(generatedInviteUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleCloseInviteDialog() {
    setInviteDialogOpen(false);
    setGeneratedInviteUrl(null);
    setCopied(false);
    setInviteRole("editor");
  }

  function handleRevokeInvite(inviteId: string) {
    if (!id || !confirm("Revoke this invite? The link will no longer work.")) return;
    revokeInviteMutation.mutate(
      { bdbId: id, inviteId },
      {
        onSuccess: () => toast("Invite revoked", "success"),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to revoke invite", "error"),
      },
    );
  }

  function handleRoleChange(userId: string, newRole: string) {
    if (!id) return;
    updateRoleMutation.mutate(
      { bdbId: id, userId, role: newRole },
      {
        onSuccess: () => toast("Role updated", "success"),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to update role", "error"),
      },
    );
  }

  function handleRemoveMember(userId: string) {
    if (!id || !confirm("Remove this member from the bdb?")) return;
    removeMemberMutation.mutate(
      { bdbId: id, userId },
      {
        onSuccess: () => toast("Member removed", "success"),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to remove member", "error"),
      },
    );
  }

  const pendingInvites = invites.filter((inv) => inv.status === "pending");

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
        {section === "access" && (
          <>
        {/* Members */}
        <section>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>
              Members ({bdb.members.length})
            </h2>
            {canManage && (
              <Button size="sm" onClick={() => setInviteDialogOpen(true)}>
                Invite
              </Button>
            )}
          </div>
          <Card>
            <Table
              columns={[
                { key: "user_id", header: "Member", render: (m) => {
                  const name = [m.first_name, m.last_name].filter(Boolean).join(" ");
                  return (
                    <div>
                      {name && <span className={styles.memberName}>{name}</span>}
                      {m.email && <span className={styles.memberEmail}>{m.email}</span>}
                      {!name && !m.email && <span className={styles.userId}>{m.user_id}</span>}
                    </div>
                  );
                }},
                { key: "role", header: "Role", render: (m) => {
                  if (!canManage || m.role === "owner") {
                    return <Badge variant={roleBadgeVariant(m.role)}>{m.role}</Badge>;
                  }
                  return (
                    <Select
                      options={[
                        { value: "editor", label: "editor" },
                        { value: "viewer", label: "viewer" },
                      ]}
                      value={m.role}
                      onChange={(e) => handleRoleChange(m.user_id, e.target.value)}
                      className={styles.roleSelect}
                    />
                  );
                }},
                ...(canManage ? [{
                  key: "actions" as const,
                  header: "",
                  render: (m: { user_id: string; role: string }) => {
                    if (m.role === "owner") return null;
                    return (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRemoveMember(m.user_id)}
                      >
                        Remove
                      </Button>
                    );
                  },
                }] : []),
              ]}
              data={bdb.members}
              rowKey={(m) => m.user_id}
            />
          </Card>
        </section>

            {/* Invites (owner only, hidden while in grace period — restore first) */}
            {canManage && pendingInvites.length > 0 && (
          <section>
            <h2 className={styles.sectionTitle}>
              Pending Invites ({pendingInvites.length})
            </h2>
            <Table
              className={styles.invitesTable}
              columns={[
                { key: "role", header: "Role", render: (inv) => (
                  <Badge variant={roleBadgeVariant(inv.role)}>{inv.role}</Badge>
                )},
                { key: "expires_at", header: "Expiration", render: (inv) => (
                  <span className={styles.expiration}>{formatExpiration(inv.expires_at)}</span>
                )},
                { key: "invite_url", header: "Link", render: (inv) => (
                  <TruncatedCell maxLength={20} copyable className={styles.inviteLink}>
                    {inv.invite_url}
                  </TruncatedCell>
                )},
                { key: "actions", header: "", render: (inv) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRevokeInvite(inv.id)}
                  >
                    Revoke
                  </Button>
                )},
              ]}
              data={pendingInvites}
              rowKey={(inv) => inv.id}
            />
              </section>
            )}

            {canManage && id && <DataAPIKeysSection bdbId={id} bdbName={bdb.name} />}
          </>
        )}

        {section === "tables" && (
        /* Tables */
        <section>
          <h2 className={styles.sectionTitle}>Tables</h2>
          {tablesLoading ? (
            <SkeletonRows />
          ) : tables.length === 0 ? (
            <EmptyState
              icon={Table2}
              title="No tables yet."
              hint="Ask your assistant to set this bdb up."
            />
          ) : (
            <div className={styles.dbLayout}>
              <div className={styles.tableList}>
                {tables.map((t) => (
                  <button
                    key={t}
                    className={[
                      styles.tableItem,
                      t === selectedTable ? styles.tableItemActive : "",
                    ].join(" ")}
                    onClick={() => selectTable(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <div className={styles.tableContent}>
                {!selectedTable && (
                  <EmptyState icon={Table2} title="Select a table to view its data." />
                )}

                {selectedTable && tableSchema && (
                  <div className={styles.schemaSection}>
                    <h3 className={styles.tableTitle}>{selectedTable}</h3>
                    <SchemaList key={selectedTable} columns={tableSchema.columns} />
                  </div>
                )}

                {selectedTable && !tableData && <SkeletonRows />}

                {selectedTable && tableData && (() => {
                  const hasMore = tableData.rows.length > rowLimit;
                  const allRows = tableData.rows.slice(0, rowLimit).map((row) => {
                    const obj: Record<string, unknown> = {};
                    tableData.columns.forEach((col, i) => {
                      obj[col.name] = row[i]?.value ?? null;
                    });
                    return obj;
                  });
                  const term = rowQuery.trim().toLowerCase();
                  const shownRows =
                    term === ""
                      ? allRows
                      : allRows.filter((obj) =>
                          tableData.columns.some((col) =>
                            formatCellValue(obj[col.name]).toLowerCase().includes(term),
                          ),
                        );
                  const countLabel =
                    term !== ""
                      ? `${shownRows.length} of ${allRows.length} row${allRows.length !== 1 ? "s" : ""}`
                      : `${allRows.length}${hasMore ? "+" : ""} row${allRows.length !== 1 ? "s" : ""}`;
                  return (
                    <div className={styles.dataSection}>
                      <div className={styles.dataHeader}>
                        <div className={styles.rowFilterWrap}>
                          <input
                            type="search"
                            className={styles.rowFilter}
                            placeholder="Filter rows…"
                            aria-label="Filter the loaded rows"
                            value={rowQuery}
                            onChange={(e) => setRowQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setRowQuery("");
                            }}
                          />
                          {rowQuery !== "" && (
                            <button
                              type="button"
                              className={styles.rowFilterClear}
                              aria-label="Clear filter"
                              onClick={() => setRowQuery("")}
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        <span className={styles.dataLabel}>{countLabel}</span>
                      </div>
                      <Card>
                        <Table
                          className={styles.dataTable}
                          columns={tableData.columns.map((col) => ({
                            key: col.name,
                            header: col.name,
                            render: (row: Record<string, unknown>) => {
                              const val = row[col.name];
                              if (isNullValue(val)) {
                                return <span className={styles.nullValue}>NULL</span>;
                              }
                              return formatCellValue(val);
                            },
                          }))}
                          data={shownRows}
                          rowKey={(_, i) => String(i)}
                          emptyMessage={term !== "" ? "No rows match the filter" : "Table is empty"}
                        />
                      </Card>
                      {hasMore && (
                        <div className={styles.loadMoreBar}>
                          <Button size="sm" variant="secondary" onClick={() => setRowLimit((l) => l + 50)}>
                            Load more
                          </Button>
                          {term !== "" && (
                            <span className={styles.loadMoreHint}>
                              The filter only covers the loaded rows.
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </section>
        )}

        {section === "views" && id && (
          <BdbViews
            bdbId={id}
            viewId={searchParams.get("view")}
            onSelectView={(viewId) => updateParams({ view: viewId })}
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

      {/* Invite creation dialog */}
      <Dialog open={inviteDialogOpen} onClose={handleCloseInviteDialog} title="Invite to bdb" side>
        <PanelBar>
          {!generatedInviteUrl ? (
            <Button size="sm" onClick={handleGenerateInvite} loading={createInviteMutation.isPending}>
              Generate link
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={handleCloseInviteDialog}>
              Done
            </Button>
          )}
        </PanelBar>
        {!generatedInviteUrl ? (
          <div className={styles.inviteForm}>
            <Select
              label="Role"
              options={[
                { value: "editor", label: "Editor" },
                { value: "viewer", label: "Viewer" },
              ]}
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
            />
          </div>
        ) : (
          <div className={styles.inviteResult}>
            <p className={styles.inviteResultLabel}>Share this link:</p>
            <div className={styles.inviteLinkRow}>
              <input
                type="text"
                readOnly
                value={generatedInviteUrl}
                className={styles.inviteLinkInput}
                onFocus={(e) => e.target.select()}
              />
              <Button size="sm" variant="secondary" onClick={handleCopyLink}>
                {copied ? "Copied!" : "Copy"}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
