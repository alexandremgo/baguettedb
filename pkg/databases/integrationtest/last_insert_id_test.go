//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestData_LastInsertRowID checks that a write answers with the id of the row it inserted, and with no id when it
// inserted none. The writes run one after the other on the same bdb, so each one could see the id of an earlier insert.
func TestData_LastInsertRowID(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT UNIQUE, qty INTEGER DEFAULT 1)",
		"CREATE VIEW loaf_names AS SELECT name FROM loaves",
		"CREATE TRIGGER loaf_names_insert INSTEAD OF INSERT ON loaf_names "+
			"BEGIN INSERT INTO loaves (name) VALUES (new.name); END")

	for _, tc := range []struct {
		name, sql string
		want      any // nil when the answer has no id
	}{
		{"update before any insert", "UPDATE loaves SET qty = 2", nil},
		{"insert", "INSERT INTO loaves (name) VALUES ('rye'), ('spelt')", float64(2)},
		{"update", "UPDATE loaves SET qty = 3", nil},
		{"delete", "DELETE FROM loaves WHERE name = 'rye'", nil},
		{"insert through a view", "INSERT INTO loaf_names (name) VALUES ('wheat')", nil},
		{"insert that is ignored", "INSERT OR IGNORE INTO loaves (name) VALUES ('spelt')", nil},
		{"insert that updates a row", "INSERT INTO loaves (name) VALUES ('spelt') " +
			"ON CONFLICT (name) DO UPDATE SET qty = qty + 1", nil},
		{"insert then update", "INSERT INTO loaves (id, name) VALUES (40, 'corn'); " +
			"UPDATE loaves SET qty = 4", float64(40)},
		{"no insert in this request", "UPDATE loaves SET qty = coalesce(nullif(last_insert_rowid(), 0), 5)", nil},
	} {
		status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
			map[string]string{"sql": tc.sql})
		if got := body["last_insert_row_id"]; status != http.StatusOK || got != tc.want {
			t.Errorf("%s = %d with the id %v, want 200 with %v", tc.name, status, got, tc.want)
		}
	}
	if got := countQuery(t, router, bdbID, token, "SELECT count(*) FROM loaves WHERE qty <> 5"); got != 0 {
		t.Errorf("%v loaves got the id of an earlier insert from last_insert_rowid(), want none", got)
	}
}
