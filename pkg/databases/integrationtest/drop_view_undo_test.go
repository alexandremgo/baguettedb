//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestChange_UndoDropView_KeepsItsTriggers checks that a dropped view comes back with its INSTEAD OF triggers, on undo
// and on a second undo after a redo, so that it can be written to as before.
func TestChange_UndoDropView_KeepsItsTriggers(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)", "CREATE VIEW names AS SELECT name FROM loaves",
		"CREATE TRIGGER names_add INSTEAD OF INSERT ON names BEGIN INSERT INTO loaves (name) VALUES (new.name); END",
		"CREATE TRIGGER names_remove INSTEAD OF DELETE ON names BEGIN DELETE FROM loaves WHERE name = old.name; END",
		"DROP VIEW names")
	for _, step := range []string{"undo", "redo", "undo"} {
		mustReverse(t, router, bdbID, token, step)
	}
	for _, tc := range []struct {
		sql   string
		names float64
	}{{"INSERT INTO names VALUES ('rye'), ('spelt')", 2}, {"DELETE FROM names WHERE name = 'rye'", 1}} {
		if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
			map[string]string{"sql": tc.sql}); status != http.StatusOK {
			t.Fatalf("%s = %d %v, want 200", tc.sql, status, body)
		}
		if got := countQuery(t, router, bdbID, token, "SELECT count(*) FROM loaves"); got != tc.names {
			t.Errorf("loaves after %s = %v, want %v", tc.sql, got, tc.names)
		}
	}
}
