-- What the app keeps for one member about one bdb, never shown to the other members: when they starred it as a
-- favourite, and when they last opened it in the web app. A row appears with the first of them and goes with its
-- membership; unstarring sets favorited_at back to NULL.
--
-- It is a table of its own rather than columns of bdb_members because SQLite has no ADD COLUMN IF NOT EXISTS, and
-- IF NOT EXISTS lets a concurrent or partial re-run succeed.
CREATE TABLE IF NOT EXISTS bdb_member_state (
    bdb_id          TEXT NOT NULL,
    user_id         TEXT NOT NULL,
    favorited_at    TIMESTAMP NULL,
    last_visited_at TIMESTAMP NULL,
    PRIMARY KEY (bdb_id, user_id),
    FOREIGN KEY (bdb_id, user_id) REFERENCES bdb_members (bdb_id, user_id) ON DELETE CASCADE
);
