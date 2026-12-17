-- What the app keeps for one member about one bdb, never shown to the other members: when they starred it as a
-- favourite, and when they last opened it in the web app. A row appears with the first of them and goes with its
-- membership; unstarring sets favorited_at back to NULL.
--
-- IF NOT EXISTS lets a concurrent or partial re-run succeed.
CREATE TABLE IF NOT EXISTS bdb_member_state (
    bdb_id          UUID NOT NULL,
    user_id         UUID NOT NULL,
    favorited_at    TIMESTAMPTZ NULL,
    last_visited_at TIMESTAMPTZ NULL,
    PRIMARY KEY (bdb_id, user_id),
    FOREIGN KEY (bdb_id, user_id) REFERENCES bdb_members (bdb_id, user_id) ON DELETE CASCADE
);
