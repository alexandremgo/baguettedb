//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestChange_UndoDropColumn_KeepsLinkedRows checks that undoing the drop of a column gives its values back and leaves
// the rows linked to the table, and those linked to them, as they were, whatever their ON DELETE action. The column can
// then be dropped again by a redo and given back by a second undo.
func TestChange_UndoDropColumn_KeepsLinkedRows(t *testing.T) {
	for _, onDelete := range []string{"ON DELETE CASCADE", "ON DELETE SET NULL", "ON DELETE RESTRICT", ""} {
		t.Run(onDelete, func(t *testing.T) {
			truncateAll(t)
			router := setupRouter(t)
			bdbID := uuid.New().String()
			token := userToken(t, uuid.New().String())
			schemaOK(t, router, bdbID, token,
				"CREATE TABLE recipes (id INTEGER PRIMARY KEY, rating INTEGER CHECK (rating <= 5), name TEXT)",
				"CREATE TABLE steps (id INTEGER PRIMARY KEY, recipe INTEGER REFERENCES recipes(id) "+onDelete+")",
				"CREATE TABLE photos (id INTEGER PRIMARY KEY, step INTEGER REFERENCES steps(id) "+onDelete+")")
			post := func(path, sql string) {
				t.Helper()
				if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, path), token,
					map[string]string{"sql": sql}); status != http.StatusOK {
					t.Fatalf("%s %q = %d %v, want 200", path, sql, status, body)
				}
			}
			post("data", "INSERT INTO recipes VALUES (1, 5, 'Rye'), (2, 4, 'Brioche')")
			post("data", "INSERT INTO steps VALUES (1, 1), (2, 1), (3, 2)")
			post("data", "INSERT INTO photos VALUES (1, 1), (2, 3)")
			post("schema", "ALTER TABLE recipes DROP COLUMN rating")

			want := func(step, sql string, want float64) {
				t.Helper()
				if got := countQuery(t, router, bdbID, token, sql); got != want {
					t.Errorf("%s after the %s = %v, want %v", sql, step, got, want)
				}
			}
			for _, step := range []string{"undo", "redo", "undo"} {
				post("changes/"+step, "")
				want(step, "SELECT count(recipe) FROM steps", 3)
				want(step, "SELECT count(step) FROM photos", 2)
				if step == "undo" {
					want(step, "SELECT sum(rating) FROM recipes", 9)
				}
			}
			if status, _ := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
				map[string]string{"sql": "INSERT INTO steps VALUES (9, 9)"}); status == http.StatusOK {
				t.Error("a step of a missing recipe was accepted, want foreign keys enforced after the undo")
			}
		})
	}
}
