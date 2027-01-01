//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestChange_UndoDrop_KeepsTheAutoincrementCounter checks that the undo of a dropped column or table does not reset the
// AUTOINCREMENT counter: a new row never gets the id of a row that was deleted, even when no row is left.
func TestChange_UndoDrop_KeepsTheAutoincrementCounter(t *testing.T) {
	for _, drop := range []string{"ALTER TABLE loaves DROP COLUMN qty", "DROP TABLE loaves"} {
		for _, deleted := range []string{"id = 3", "id > 0"} {
			t.Run(drop+", "+deleted+" deleted", func(t *testing.T) {
				truncateAll(t)
				router := setupRouter(t)
				bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
				write := func(sql string) {
					t.Helper()
					if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
						map[string]string{"sql": sql}); status != http.StatusOK {
						t.Fatalf("%s = %d %v, want 200", sql, status, body)
					}
				}
				schemaOK(t, router, bdbID, token,
					"CREATE TABLE loaves (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, qty INTEGER)")
				write("INSERT INTO loaves (name, qty) VALUES ('rye', 1), ('spelt', 2), ('wheat', 3)")
				write("DELETE FROM loaves WHERE " + deleted)

				schemaOK(t, router, bdbID, token, drop)
				for _, step := range []string{"undo", "redo", "undo"} {
					mustReverse(t, router, bdbID, token, step)
				}
				write("INSERT INTO loaves (name) VALUES ('brioche')")
				if got := countQuery(t, router, bdbID, token,
					"SELECT id FROM loaves WHERE name = 'brioche'"); got != 4 {
					t.Errorf("id of the new loaf = %v, want 4", got)
				}
				if got := countQuery(t, router, bdbID, token, "SELECT count(*) FROM sqlite_sequence "+
					"WHERE name IN ('loaves', '_revert_rebuild_loaves')"); got != 1 {
					t.Errorf("%v counters for the table, want 1", got)
				}
			})
		}
	}
}
