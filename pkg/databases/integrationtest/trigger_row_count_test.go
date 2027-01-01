//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestData_AffectedRowCount_Triggers checks that a write counts the rows a trigger wrote in its place, as for a view,
// and doesn't count the rows a trigger wrote on top of its own. The writes run one after the other on the same bdb.
func TestData_AffectedRowCount_Triggers(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT, sold INTEGER DEFAULT 0)",
		"CREATE TABLE openings (id INTEGER PRIMARY KEY, oven TEXT)",
		"CREATE TABLE ovens (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE VIEW loaf_names AS SELECT id, name FROM loaves",
		"CREATE TRIGGER names_insert INSTEAD OF INSERT ON loaf_names "+
			"BEGIN INSERT INTO loaves (name) VALUES (new.name); END",
		"CREATE TRIGGER names_update INSTEAD OF UPDATE ON loaf_names "+
			"BEGIN UPDATE loaves SET name = new.name WHERE id = old.id; END",
		"CREATE TRIGGER names_delete INSTEAD OF DELETE ON loaf_names BEGIN DELETE FROM loaves WHERE id = old.id; END",
		"CREATE TRIGGER ovens_insert AFTER INSERT ON ovens BEGIN INSERT INTO openings (oven) VALUES (new.name); END",
		// A deleted loaf is kept, and marked as sold.
		"CREATE TRIGGER loaves_sold BEFORE DELETE ON loaves WHEN old.name = 'corn' "+
			"BEGIN UPDATE loaves SET sold = 1 WHERE id = old.id; SELECT RAISE(IGNORE); END")

	for _, tc := range []struct {
		name, sql string
		want      float64
	}{
		{"insert through a view", "INSERT INTO loaf_names (name) VALUES ('rye'), ('spelt'), ('corn')", 3},
		{"update through a view", "UPDATE loaf_names SET name = 'wheat' WHERE name = 'rye'", 1},
		{"delete through a view", "DELETE FROM loaf_names WHERE name = 'wheat'", 1},
		{"update of no row through a view", "UPDATE loaf_names SET name = 'oat' WHERE name = 'rye'", 0},
		{"view and table in one request", "UPDATE loaves SET sold = 0; " +
			"INSERT INTO loaf_names (name) VALUES ('oat')", 3},
		{"delete that a trigger turns into an update", "DELETE FROM loaves WHERE name = 'corn'", 1},
		{"insert with a trigger that adds a row", "INSERT INTO ovens (name) VALUES ('stone')", 1},
		{"update of no row", "UPDATE ovens SET name = 'deck' WHERE name = 'rack'", 0},
	} {
		status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
			map[string]string{"sql": tc.sql})
		if got := body["affected_row_count"]; status != http.StatusOK || got != tc.want {
			t.Errorf("%s = %d with %v rows, want 200 with %v (%v)", tc.name, status, got, tc.want, body["error"])
		}
	}
}
