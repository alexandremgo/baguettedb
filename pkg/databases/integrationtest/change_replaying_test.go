//go:build integration

package integrationtest

import (
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// setupReplayingTrigger creates a bdb whose loaves table has a trigger declared WHEN NOT replaying(), logging each
// deleted loaf into loaf_log, deletes the rye loaf once, and returns the router, bdb id and token.
func setupReplayingTrigger(t *testing.T) (http.Handler, string, string) {
	t.Helper()
	truncateAll(t)
	router := setupRouter(t)
	bdbID := uuid.New().String()
	token := userToken(t, uuid.New().String())

	for _, sql := range []string{
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE TABLE loaf_log (id INTEGER PRIMARY KEY, note TEXT)",
		"CREATE TRIGGER loaves_log AFTER DELETE ON loaves WHEN NOT replaying() BEGIN " +
			"INSERT INTO loaf_log (note) VALUES ('removed ' || old.name); END",
	} {
		if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
			map[string]string{"sql": sql}); status != http.StatusOK {
			t.Fatalf("%s: status %d (body: %v)", sql, status, body)
		}
	}
	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves (name) VALUES ('rye')"})
	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "DELETE FROM loaves WHERE name = 'rye'"})
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaf_log"); c != 1 {
		t.Fatalf("loaf_log after the delete = %v, want 1", c)
	}
	return router, bdbID, token
}

// TestChange_Replaying_UndoRedoWriteTriggerRowsOnce checks that undo and redo of a delete whose trigger, declared
// WHEN NOT replaying(), wrote a log row put back exactly the recorded rows: the trigger does not run during the
// replay, so redo leaves one log row, not two.
func TestChange_Replaying_UndoRedoWriteTriggerRowsOnce(t *testing.T) {
	router, bdbID, token := setupReplayingTrigger(t)

	if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/undo"), token,
		nil); status != http.StatusOK {
		t.Fatalf("undo status = %d (body: %v)", status, body)
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaves"); c != 1 {
		t.Errorf("loaves after undo = %v, want the rye loaf back", c)
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaf_log"); c != 0 {
		t.Errorf("loaf_log after undo = %v, want 0: undo takes back the whole batch, the trigger's log row included", c)
	}

	if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/redo"), token,
		nil); status != http.StatusOK {
		t.Fatalf("redo status = %d (body: %v)", status, body)
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaves"); c != 0 {
		t.Errorf("loaves after redo = %v, want the rye loaf deleted again", c)
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaf_log"); c != 1 {
		t.Errorf("loaf_log after redo = %v, want the one recorded row, not a second one", c)
	}
}

// TestChange_Replaying_RevertBatchSkipsTrigger checks that reverting the delete's batch restores the loaf and removes
// its log row without the trigger writing anything during the replay.
func TestChange_Replaying_RevertBatchSkipsTrigger(t *testing.T) {
	router, bdbID, token := setupReplayingTrigger(t)

	_, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "query"), token,
		map[string]string{"sql": "SELECT batch_id FROM _change_log WHERE table_name = 'loaf_log'"})
	batchID := extractRowValues(t, resp["rows"].([]any)[0])[0].(string)

	if status, body := testutil.DoRequest(t, router, http.MethodPost,
		dbPath(bdbID, "changes/batch/"+batchID+"/revert"), token, nil); status != http.StatusOK {
		t.Fatalf("revert status = %d (body: %v)", status, body)
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaves"); c != 1 {
		t.Errorf("loaves after revert = %v, want the rye loaf back", c)
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaf_log"); c != 0 {
		t.Errorf("loaf_log after revert = %v, want no row", c)
	}
}

// triggerSQL returns the stored CREATE TRIGGER statement of the named trigger.
func triggerSQL(t *testing.T, router http.Handler, bdbID, token, name string) string {
	t.Helper()
	_, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "query"), token,
		map[string]string{"sql": "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = '" + name + "'"})
	rows := resp["rows"].([]any)
	if len(rows) != 1 {
		t.Fatalf("trigger %q: %d rows in sqlite_master, want 1", name, len(rows))
	}
	return extractRowValues(t, rows[0])[0].(string)
}

// schemaOK runs each DDL statement and fails the test on a non-200 answer.
func schemaOK(t *testing.T, router http.Handler, bdbID, token string, stmts ...string) {
	t.Helper()
	for _, sql := range stmts {
		if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
			map[string]string{"sql": sql}); status != http.StatusOK {
			t.Fatalf("%s: status %d (body: %v)", sql, status, body)
		}
	}
}

// TestChange_Replaying_GuardAddedToRegularWriteTrigger checks that a trigger written without any condition, whose
// body writes a regular table, is stored with WHEN NOT replaying(), so redo of the delete it logged leaves one log
// row, and that a trigger with its own WHEN keeps it, in parentheses, before the added condition.
func TestChange_Replaying_GuardAddedToRegularWriteTrigger(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID := uuid.New().String()
	token := userToken(t, uuid.New().String())

	schemaOK(t, router, bdbID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT, qty INTEGER)",
		"CREATE TABLE loaf_log (id INTEGER PRIMARY KEY, note TEXT)",
		"CREATE TRIGGER loaves_log AFTER DELETE ON loaves BEGIN "+
			"INSERT INTO loaf_log (note) VALUES ('removed ' || old.name); END",
		"CREATE TRIGGER loaves_restock AFTER UPDATE OF qty ON loaves WHEN new.qty = 0 BEGIN "+
			"INSERT INTO loaf_log (note) VALUES ('sold out ' || new.name); END",
	)
	if got := triggerSQL(t, router, bdbID, token, "loaves_log"); !strings.Contains(got,
		"ON loaves WHEN NOT replaying() BEGIN") {
		t.Errorf("loaves_log stored as %q, want WHEN NOT replaying() added", got)
	}
	if got := triggerSQL(t, router, bdbID, token, "loaves_restock"); !strings.Contains(got,
		"WHEN (new.qty = 0) AND NOT replaying() BEGIN") {
		t.Errorf("loaves_restock stored as %q, want its WHEN kept before the added condition", got)
	}

	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves (name, qty) VALUES ('rye', 3)"})
	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "DELETE FROM loaves WHERE name = 'rye'"})
	for _, step := range []string{"changes/undo", "changes/redo"} {
		if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, step), token,
			nil); status != http.StatusOK {
			t.Fatalf("%s status = %d (body: %v)", step, status, body)
		}
	}
	if c := countQuery(t, router, bdbID, token, "SELECT COUNT(*) FROM loaf_log"); c != 1 {
		t.Errorf("loaf_log after undo then redo = %v, want the one recorded row", c)
	}
}

// TestChange_Replaying_FullTextTriggerKeepsRunning checks that a trigger keeping a full-text index in sync is stored
// as written and still runs during undo and redo, so the index finds a deleted row again after undo and no longer
// after redo.
func TestChange_Replaying_FullTextTriggerKeepsRunning(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID := uuid.New().String()
	token := userToken(t, uuid.New().String())

	const ftsTrigger = "CREATE TRIGGER loaves_fts_ad AFTER DELETE ON loaves BEGIN " +
		"INSERT INTO loaves_fts(loaves_fts, rowid, name) VALUES ('delete', old.id, old.name); END"
	schemaOK(t, router, bdbID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE VIRTUAL TABLE loaves_fts USING fts5(name, content='loaves', content_rowid='id')",
		"CREATE TRIGGER loaves_fts_ai AFTER INSERT ON loaves BEGIN "+
			"INSERT INTO loaves_fts(rowid, name) VALUES (new.id, new.name); END",
		ftsTrigger,
	)
	if got := triggerSQL(t, router, bdbID, token, "loaves_fts_ad"); got != ftsTrigger {
		t.Errorf("loaves_fts_ad stored as %q, want it unchanged", got)
	}

	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves (name) VALUES ('sourdough')"})
	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "DELETE FROM loaves WHERE name = 'sourdough'"})
	const search = "SELECT COUNT(*) FROM loaves_fts WHERE loaves_fts MATCH 'sourdough'"

	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/undo"), token, nil)
	if c := countQuery(t, router, bdbID, token, search); c != 1 {
		t.Errorf("index hits after undo = %v, want the restored row found", c)
	}
	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/redo"), token, nil)
	if c := countQuery(t, router, bdbID, token, search); c != 0 {
		t.Errorf("index hits after redo = %v, want the deleted row gone from the index", c)
	}
}

// TestChange_Replaying_MixedTriggerRefused checks that a trigger writing both a regular table and a full-text index
// is refused with 400 and a message saying to split it, and is not created.
func TestChange_Replaying_MixedTriggerRefused(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID := uuid.New().String()
	token := userToken(t, uuid.New().String())

	schemaOK(t, router, bdbID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE TABLE loaf_log (id INTEGER PRIMARY KEY, note TEXT)",
		"CREATE VIRTUAL TABLE loaves_fts USING fts5(name, content='loaves', content_rowid='id')",
	)
	status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
		map[string]string{"sql": "CREATE TRIGGER loaves_both AFTER INSERT ON loaves BEGIN " +
			"INSERT INTO loaves_fts(rowid, name) VALUES (new.id, new.name); " +
			"INSERT INTO loaf_log (note) VALUES (new.name); END"})
	if status != http.StatusBadRequest {
		t.Fatalf("mixed trigger status = %d, want %d (body: %v)", status, http.StatusBadRequest, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "trigger of its own") {
		t.Errorf("error = %q, want it to say to put the index sync in its own trigger", msg)
	}
	if c := countQuery(t, router, bdbID, token,
		"SELECT COUNT(*) FROM sqlite_master WHERE name = 'loaves_both'"); c != 0 {
		t.Errorf("loaves_both in sqlite_master = %v, want it not created", c)
	}
}
