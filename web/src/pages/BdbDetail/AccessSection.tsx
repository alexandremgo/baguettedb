/** A bdb's Access part: its members with their roles and, for the owner, the pending invites, the Data API keys and the
 *  panel that makes an invite link. */

import { useState } from "react";
import type { Bdb } from "../../api/bdbs";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Dialog, PanelBar } from "../../components/Dialog";
import { Select } from "../../components/Select";
import { Table } from "../../components/Table";
import { useToast } from "../../components/Toast";
import { TruncatedCell } from "../../components/TruncatedCell/TruncatedCell";
import { useRemoveMember, useUpdateMemberRole } from "../../hooks/useBdbMutations";
import { useCreateInvite, useRevokeInvite } from "../../hooks/useInviteMutations";
import { useBdbInvites } from "../../hooks/useInvites";
import { roleBadgeVariant } from "../../utils/bdbDisplay";
import { DataAPIKeysSection } from "./DataAPIKeysSection";
import styles from "./AccessSection.module.css";

interface AccessSectionProps {
  bdb: Bdb;
  /** Whether the reader may invite, change roles and manage the keys: the owner of a bdb not set to be deleted. */
  canManage: boolean;
}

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

export function AccessSection({ bdb, canManage }: AccessSectionProps) {
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState("editor");
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const { toast } = useToast();
  const { data: invites = [] } = useBdbInvites(canManage ? bdb.id : undefined);
  const createInviteMutation = useCreateInvite();
  const revokeInviteMutation = useRevokeInvite();
  const updateRoleMutation = useUpdateMemberRole();
  const removeMemberMutation = useRemoveMember();

  function handleGenerateInvite() {
    createInviteMutation.mutate(
      { bdbId: bdb.id, data: { role: inviteRole } },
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
    if (!confirm("Revoke this invite? The link will no longer work.")) return;
    revokeInviteMutation.mutate(
      { bdbId: bdb.id, inviteId },
      {
        onSuccess: () => toast("Invite revoked", "success"),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to revoke invite", "error"),
      },
    );
  }

  function handleRoleChange(userId: string, newRole: string) {
    updateRoleMutation.mutate(
      { bdbId: bdb.id, userId, role: newRole },
      {
        onSuccess: () => toast("Role updated", "success"),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to update role", "error"),
      },
    );
  }

  function handleRemoveMember(userId: string) {
    if (!confirm("Remove this member from the bdb?")) return;
    removeMemberMutation.mutate(
      { bdbId: bdb.id, userId },
      {
        onSuccess: () => toast("Member removed", "success"),
        onError: (err) => toast(err instanceof Error ? err.message : "Failed to remove member", "error"),
      },
    );
  }

  const pendingInvites = invites.filter((inv) => inv.status === "pending");

  return (
    <>
      <section>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Members ({bdb.members.length})</h2>
          {canManage && (
            <Button size="sm" onClick={() => setInviteDialogOpen(true)}>
              Invite
            </Button>
          )}
        </div>
        <Card>
          <Table
            columns={[
              {
                key: "user_id",
                header: "Member",
                render: (m) => {
                  const name = [m.first_name, m.last_name].filter(Boolean).join(" ");
                  return (
                    <div>
                      {name && <span className={styles.memberName}>{name}</span>}
                      {m.email && <span className={styles.memberEmail}>{m.email}</span>}
                      {!name && !m.email && <span className={styles.userId}>{m.user_id}</span>}
                    </div>
                  );
                },
              },
              {
                key: "role",
                header: "Role",
                render: (m) => {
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
                },
              },
              ...(canManage
                ? [
                    {
                      key: "actions" as const,
                      header: "",
                      render: (m: { user_id: string; role: string }) => {
                        if (m.role === "owner") return null;
                        return (
                          <Button variant="ghost" size="sm" onClick={() => handleRemoveMember(m.user_id)}>
                            Remove
                          </Button>
                        );
                      },
                    },
                  ]
                : []),
            ]}
            data={bdb.members}
            rowKey={(m) => m.user_id}
          />
        </Card>
      </section>

      {canManage && pendingInvites.length > 0 && (
        <section>
          <h2 className={styles.sectionTitle}>Pending Invites ({pendingInvites.length})</h2>
          <Table
            className={styles.invitesTable}
            columns={[
              {
                key: "role",
                header: "Role",
                render: (inv) => <Badge variant={roleBadgeVariant(inv.role)}>{inv.role}</Badge>,
              },
              {
                key: "expires_at",
                header: "Expiration",
                render: (inv) => <span className={styles.expiration}>{formatExpiration(inv.expires_at)}</span>,
              },
              {
                key: "invite_url",
                header: "Link",
                render: (inv) => (
                  <TruncatedCell maxLength={20} copyable className={styles.inviteLink}>
                    {inv.invite_url}
                  </TruncatedCell>
                ),
              },
              {
                key: "actions",
                header: "",
                render: (inv) => (
                  <Button variant="ghost" size="sm" onClick={() => handleRevokeInvite(inv.id)}>
                    Revoke
                  </Button>
                ),
              },
            ]}
            data={pendingInvites}
            rowKey={(inv) => inv.id}
          />
        </section>
      )}

      {canManage && <DataAPIKeysSection bdbId={bdb.id} bdbName={bdb.name} />}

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
    </>
  );
}
