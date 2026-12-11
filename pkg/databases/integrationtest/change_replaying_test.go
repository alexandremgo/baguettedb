//go:build integration

package integrationtest

import (
	"net/http"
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
