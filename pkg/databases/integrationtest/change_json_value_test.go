//go:build integration

package integrationtest

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// loafTags returns the tags column of the loaf with the given id as stored, with its storage class.
func loafTags(t *testing.T, router http.Handler, token, bdbID string, id int) (tags any, storage any) {
	t.Helper()
	status, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "query"), token,
		map[string]string{"sql": fmt.Sprintf("SELECT tags, typeof(tags) FROM loaves WHERE id = %d", id)})
	if status != http.StatusOK {
		t.Fatalf("query status = %d, want %d: %v", status, http.StatusOK, resp)
	}
	rows := resp["rows"].([]any)
	if len(rows) != 1 {
		t.Fatalf("loaf %d: %d rows, want 1", id, len(rows))
	}
	values := extractRowValues(t, rows[0])
	return values[0], values[1]
}

// TestChange_UndoRedo_UpdateWritingJSONFunctionResult checks that an update storing the result of a JSON function
// in a text column can be undone and redone: the change log records such a value as a JSON array, not as the text
// the row holds, and the two must still count as the same value, the column ending up as valid JSON text.
func TestChange_UndoRedo_UpdateWritingJSONFunctionResult(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	userID := uuid.New().String()
	bdbID := uuid.New().String()
	token := userToken(t, userID)

	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
		map[string]string{"sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT, tags TEXT)"})
	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": `INSERT INTO loaves (name, tags) VALUES ('rye', '["dark"]')`})

	status, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": `UPDATE loaves SET name = 'dark rye', ` +
			`tags = (SELECT json_group_array(value) FROM json_each('["dark","seeded"]')) WHERE id = 1`})
	if status != http.StatusOK {
		t.Fatalf("update status = %d, want %d: %v", status, http.StatusOK, resp)
	}

	status, resp = testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/undo"), token, nil)
	if status != http.StatusOK {
		t.Fatalf("undo status = %d, want %d: %v", status, http.StatusOK, resp)
	}
	if tags, _ := loafTags(t, router, token, bdbID, 1); tags != `["dark"]` {
		t.Errorf("tags after undo = %v, want %q", tags, `["dark"]`)
	}

	status, resp = testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/redo"), token, nil)
	if status != http.StatusOK {
		t.Fatalf("redo status = %d, want %d: %v", status, http.StatusOK, resp)
	}
	tags, storage := loafTags(t, router, token, bdbID, 1)
	if tags != `["dark","seeded"]` || storage != "text" {
		t.Errorf("tags after redo = %v (%v), want %q stored as text", tags, storage, `["dark","seeded"]`)
	}

	// The redone row is again one the change log recognizes: a second undo goes through.
	status, resp = testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/undo"), token, nil)
	if status != http.StatusOK {
		t.Fatalf("second undo status = %d, want %d: %v", status, http.StatusOK, resp)
	}
}

// TestChange_UndoRedo_InsertWritingJSONFunctionResult checks the same for an insert storing a JSON object built by a
// JSON function: undone, the row goes; redone, it comes back holding that object as valid JSON text.
func TestChange_UndoRedo_InsertWritingJSONFunctionResult(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	userID := uuid.New().String()
	bdbID := uuid.New().String()
	token := userToken(t, userID)

	testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
		map[string]string{"sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT, tags TEXT)"})
	status, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": `INSERT INTO loaves (name, tags) ` +
			`VALUES ('spelt', json_object('grain', 'spelt', 'hydration', 0.75, 'note', 'a <b>bold</b> crust'))`})
	if status != http.StatusOK {
		t.Fatalf("insert status = %d, want %d: %v", status, http.StatusOK, resp)
	}
	stored, _ := loafTags(t, router, token, bdbID, 1)

	status, resp = testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/undo"), token, nil)
	if status != http.StatusOK {
		t.Fatalf("undo status = %d, want %d: %v", status, http.StatusOK, resp)
	}
	status, resp = testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/redo"), token, nil)
	if status != http.StatusOK {
		t.Fatalf("redo status = %d, want %d: %v", status, http.StatusOK, resp)
	}

	_, check := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "query"), token,
		map[string]string{"sql": "SELECT typeof(tags), json_valid(tags), tags ->> '$.grain', tags ->> '$.hydration', " +
			"tags ->> '$.note' FROM loaves WHERE id = 1"})
	got := extractRowValues(t, check["rows"].([]any)[0])
	want := []any{"text", float64(1), "spelt", 0.75, "a <b>bold</b> crust"}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("after redo, value %d = %v, want %v (stored before the undo: %v)", i, got[i], want[i], stored)
		}
	}
}
