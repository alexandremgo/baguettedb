/** Home: the bdbs you opened most recently as tiles, then every bdb you belong to in a table you can narrow to yours
 *  or to those shared with you, and filter by name. A new account sees the starter gallery instead. */

import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Bdb } from "../../api/bdbs";
import { useAuth } from "../../auth";
import { BdbTile } from "../../components/BdbTile";
import { Button } from "../../components/Button";
import { Search, Users } from "../../components/icons";
import { Skeleton } from "../../components/Skeleton";
import { StarterGallery } from "../../components/StarterGallery";
import { Table } from "../../components/Table";
import { useToast } from "../../components/Toast";
import { useBdbs } from "../../hooks/useBdbs";
import { useRestoreBdb } from "../../hooks/useBdbMutations";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { bdbOwnerAttribution } from "../../utils/bdbDisplay";
import { byRecentVisit } from "../../utils/bdbOrder";
import { bdbTileColor, bdbTileText } from "../../utils/bdbTile";
import { formatPurgeDate } from "../../utils/date";
import { nameMatches } from "../../utils/searchText";
import styles from "./BdbList.module.css";

/** How many recently visited bdbs Home shows as tiles. */
const RECENT_COUNT = 5;

type Show = "all" | "mine" | "shared";

const SHOW_LABELS: Record<Show, string> = { all: "All", mine: "Mine", shared: "Shared with me" };

/** Says who holds a bdb: "Only you", or how many people. */
function membersText(bdb: Bdb): string {
  return bdb.members.length <= 1 ? "Only you" : `${bdb.members.length} people`;
}

/** Capitalises a role for display: "editor" → "Editor". */
function roleText(bdb: Bdb): string {
  const role = bdb.my_role ?? "";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export function BdbList() {
  const { data: bdbs = [], isLoading } = useBdbs();
  const { user } = useAuth();
  const navigate = useNavigate();
  const phone = useMediaQuery("(max-width: 768px)");
  const [show, setShow] = useState<Show>("all");
  const [query, setQuery] = useState("");

  const ordered = useMemo(() => byRecentVisit(bdbs, user?.id ?? ""), [bdbs, user?.id]);
  const recent = ordered.filter((b) => b.my_last_visited_at).slice(0, RECENT_COUNT);
  const listed = ordered.filter((b) => {
    if (show === "mine" && b.my_role !== "owner") return false;
    if (show === "shared" && b.my_role === "owner") return false;
    return nameMatches(b.name, query);
  });

  if (isLoading) {
    return (
      <div className={styles.page}>
        <Skeleton className={styles.skeletonTitle} />
        <Skeleton className={styles.skeletonLine} />
        <Skeleton className={styles.skeletonLine} />
      </div>
    );
  }

  if (bdbs.length === 0) {
    return (
      <StarterGallery
        title="Welcome to BaguetteDB"
        subtitle="create your first bdb from a starter, which comes with its tables, formulas and a skill."
      />
    );
  }

  return (
    <div className={styles.page}>
      {/* Read by screen readers only: the page opens on its content, but still has a title. */}
      <h1 className={styles.hiddenTitle}>Home</h1>

      {recent.length > 0 && (
        <section aria-labelledby="home-recent" className={styles.section}>
          <h2 id="home-recent" className={styles.sectionTitle}>
            Recently visited
          </h2>
          <div className={styles.recent}>
            {recent.map((bdb) => (
              <Link key={bdb.id} to={`/bdbs/${bdb.id}`} className={styles.recentCard}>
                <span className={[styles.recentBand, styles[`band${bdbTileColor(bdb.id)}`]].join(" ")} />
                <span className={styles.recentBody}>
                  <BdbTile id={bdb.id} name={bdb.name} size={30} className={styles.recentTile} />
                  <span className={styles.recentName}>{bdbTileText(bdb.name).label}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="home-all" className={styles.section}>
        <div className={styles.toolbar}>
          <h2 id="home-all" className={styles.sectionTitle}>
            All bdbs
          </h2>
          <div role="group" aria-label="Show" className={styles.showGroup}>
            {(Object.keys(SHOW_LABELS) as Show[]).map((value) => (
              <button
                key={value}
                type="button"
                className={[styles.showButton, show === value ? styles.showButtonOn : ""].join(" ")}
                aria-pressed={show === value}
                onClick={() => setShow(value)}
              >
                {SHOW_LABELS[value]}
              </button>
            ))}
          </div>
          <label className={styles.find}>
            <Search size={14} aria-hidden="true" />
            <input
              className={styles.findInput}
              placeholder="Find a bdb"
              aria-label="Find a bdb"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        {phone ? (
          <ul className={styles.list}>
            {listed.map((bdb) => (
              <li key={bdb.id}>
                <Link to={`/bdbs/${bdb.id}`} className={styles.listRow}>
                  <BdbTile id={bdb.id} name={bdb.name} size={30} />
                  <span className={styles.listText}>
                    <span className={styles.listName}>{bdbTileText(bdb.name).label}</span>
                    {bdb.description && <span className={styles.listDescription}>{bdb.description}</span>}
                    <span className={styles.listMeta}>
                      {roleText(bdb)} · {membersText(bdb)}
                    </span>
                  </span>
                </Link>
                <PurgeNotice bdb={bdb} />
              </li>
            ))}
            {listed.length === 0 && <li className={styles.none}>No bdb matches.</li>}
          </ul>
        ) : (
          <Table
            className={styles.table}
            data={listed}
            rowKey={(bdb) => bdb.id}
            emptyMessage="No bdb matches"
            onRowClick={(bdb) => navigate(`/bdbs/${bdb.id}`)}
            columns={[
              { key: "name", header: "Name", render: (bdb) => <NameCell bdb={bdb} /> },
              { key: "role", header: "Your role", render: (bdb) => roleText(bdb) },
              { key: "members", header: "Members", render: (bdb) => membersText(bdb) },
            ]}
          />
        )}
      </section>
    </div>
  );
}

/** The name cell of a bdb's row: its tile, its name and, under it, its description or its deletion date. A bdb
 *  someone else owns shows the people icon, with its owner on hover. */
function NameCell({ bdb }: { bdb: Bdb }) {
  const owner = bdbOwnerAttribution(bdb);
  return (
    <span className={[styles.nameCell, bdb.deleted_at ? styles.deleted : ""].join(" ")}>
      <BdbTile id={bdb.id} name={bdb.name} size={24} />
      <span className={styles.nameText}>
        <span className={styles.name}>
          {bdbTileText(bdb.name).label}
          {bdb.my_role !== "owner" && (
            <span className={styles.shared} title={owner ? `Shared with you by ${owner}` : "Shared with you"}>
              <Users size={13} aria-hidden="true" />
            </span>
          )}
        </span>
        {bdb.deleted_at ? (
          <PurgeNotice bdb={bdb} />
        ) : (
          bdb.description && <span className={styles.description}>{bdb.description}</span>
        )}
      </span>
    </span>
  );
}

/** For a bdb its owner deleted: when it goes for good, and a Restore button for the owner. */
function PurgeNotice({ bdb }: { bdb: Bdb }) {
  const { toast } = useToast();
  const restore = useRestoreBdb();
  if (!bdb.deleted_at) return null;
  return (
    <span className={styles.purge}>
      Deleted, gone for good on {formatPurgeDate(bdb.purge_at)}
      {bdb.my_role === "owner" && (
        <Button
          size="sm"
          variant="secondary"
          loading={restore.isPending}
          onClick={(e) => {
            e.stopPropagation();
            restore.mutate(bdb.id, {
              onSuccess: () => toast("bdb restored.", "success"),
              onError: (err) => toast(err instanceof Error ? err.message : "Failed to restore bdb", "error"),
            });
          }}
        >
          Restore
        </Button>
      )}
    </span>
  );
}
