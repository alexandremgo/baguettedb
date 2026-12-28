//go:build integration

package integrationtest

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// dependentsSQL gives the statements of the bdb's own indexes, triggers and views, one per line of a single value.
const dependentsSQL = `SELECT group_concat(sql, char(10)) FROM sqlite_master WHERE type <> 'table'
	AND sql IS NOT NULL AND substr(name, 1, 1) <> '_' AND substr(tbl_name, 1, 1) <> '_'`

// TestChange_UndoDrop_KeepsDependents checks that reverting the drop of a column, or of the whole table, leaves the bdb
// with the indexes, triggers and views it had, those created since included, and that they still work. Undoing then
// redoing the revert leaves the same ones.
func TestChange_UndoDrop_KeepsDependents(t *testing.T) {
	const (
		dropColumn  = "ALTER TABLE recipes DROP COLUMN rating"
		createIndex = "CREATE INDEX recipes_minutes ON recipes (minutes)"
	)
	for _, tc := range []struct{ name, drop, since string }{
		{name: "column", drop: dropColumn},
		{name: "column, then an index created", drop: dropColumn, since: createIndex},
		{name: "column, and an index created with it", drop: dropColumn + "; " + createIndex},
		{name: "column, and an index dropped with it", drop: "DROP INDEX recipes_name; " + dropColumn},
		{name: "table", drop: "DROP TABLE recipes"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			truncateAll(t)
			router := setupRouter(t)
			bdbID := uuid.New().String()
			token := userToken(t, uuid.New().String())
			post := func(path, sql string) map[string]any {
				t.Helper()
				status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, path), token,
					map[string]string{"sql": sql})
				if status != http.StatusOK {
					t.Fatalf("%s %q = %d %v, want 200", path, sql, status, body)
				}
				return body
			}
			dependents := func() []string {
				t.Helper()
				list := extractRowValues(t, post("query", dependentsSQL)["rows"].([]any)[0])[0].(string)
				return slices.Sorted(strings.SplitSeq(list, "\n"))
			}
			schemaOK(t, router, bdbID, token,
				"CREATE TABLE recipes (id INTEGER PRIMARY KEY, name TEXT, rating INTEGER, minutes INTEGER)",
				"CREATE TABLE steps (id INTEGER PRIMARY KEY, recipe INTEGER)",
				"CREATE TABLE journal (entry TEXT)",
				"CREATE UNIQUE INDEX recipes_name ON recipes (name)",
				"CREATE VIEW quick AS SELECT id, name FROM recipes WHERE minutes < 30",
				"CREATE VIEW quick_names AS SELECT name FROM quick",
				"CREATE TRIGGER recipes_journal AFTER INSERT ON recipes "+
					"BEGIN INSERT INTO journal VALUES (new.name); END",
				"CREATE TRIGGER steps_minutes AFTER INSERT ON steps "+
					"BEGIN UPDATE recipes SET minutes = minutes + 1 WHERE id = new.recipe; END")
			post("data", "INSERT INTO recipes VALUES (1, 'Rye', 5, 20), (2, 'Brioche', 4, 90)")

			want := dependents()
			batchID := post("schema", tc.drop)["batch_id"].(string)
			if tc.since != "" {
				post("schema", tc.since)
				want = append(want, tc.since)
				slices.Sort(want)
			}
			post("changes/batch/"+batchID+"/revert", "")
			if got := dependents(); !slices.Equal(got, want) {
				t.Errorf("indexes, triggers and views after the revert:\n%q\nwant:\n%q", got, want)
			}
			mustReverse(t, router, bdbID, token, "undo")
			mustReverse(t, router, bdbID, token, "redo")
			if got := dependents(); !slices.Equal(got, want) {
				t.Errorf("indexes, triggers and views after an undo and a redo:\n%q\nwant:\n%q", got, want)
			}

			post("data", "INSERT INTO recipes VALUES (3, 'Fougasse', 3, 10)")
			post("data", "INSERT INTO steps VALUES (1, 3)")
			for sql, want := range map[string]float64{
				"SELECT count(*) FROM quick_names":         2,
				"SELECT count(*) FROM journal":             3,
				"SELECT minutes FROM recipes WHERE id = 3": 11,
				"SELECT sum(rating) FROM recipes":          12,
			} {
				if got := countQuery(t, router, bdbID, token, sql); got != want {
					t.Errorf("%s after the revert = %v, want %v", sql, got, want)
				}
			}
		})
	}
}
