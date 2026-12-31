//go:build integration

package integrationtest

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// setupLoaves returns the router of a stack with a bdb that has a table loaves of two rows, its id and its owner's
// token.
func setupLoaves(t *testing.T) (router chi.Router, bdbID, token string) {
	t.Helper()
	truncateAll(t)
	router = setupRouter(t)
	bdbID, token = uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token, "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT, qty INTEGER)")
	if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves VALUES (1, 'rye', 3), (2, 'spelt', 5)"}); status != http.StatusOK {
		t.Fatalf("inserting the loaves = %d %v, want 200", status, body)
	}
	return router, bdbID, token
}

// tableSQL returns the names of the bdb's tables with their columns, e.g. "loaves(id,name,qty)".
func tableSQL(t *testing.T, router chi.Router, bdbID, token string) string {
	t.Helper()
	_, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "query"), token, map[string]string{
		"sql": `SELECT group_concat(t.name || '(' || (SELECT group_concat(name) FROM pragma_table_info(t.name)) || ')')
			FROM sqlite_master t WHERE type = 'table' AND name NOT LIKE '\_%' ESCAPE '\' AND name NOT LIKE 'sqlite%'`})
	return extractRowValues(t, resp["rows"].([]any)[0])[0].(string)
}

// TestAlterTable_NamesInAnotherCase checks that an ALTER TABLE that writes the names of the table and the column in
// another case is logged under their real names, and that undo and redo work and give back the names as they were.
func TestAlterTable_NamesInAnotherCase(t *testing.T) {
	const before = "loaves(id,name,qty)"
	for _, tc := range []struct{ sql, after string }{
		{"ALTER TABLE LOAVES ADD COLUMN note TEXT", "loaves(id,name,qty,note)"},
		{"ALTER TABLE LOAVES DROP COLUMN QTY", "loaves(id,name)"},
		{`ALTER TABLE "Loaves" RENAME COLUMN "Qty" TO amount`, "loaves(id,name,amount)"},
		{"ALTER TABLE LOAVES RENAME TO breads", "breads(id,name,qty)"},
	} {
		t.Run(tc.sql, func(t *testing.T) {
			router, bdbID, token := setupLoaves(t)
			schemaOK(t, router, bdbID, token, tc.sql)
			if got := countQuery(t, router, bdbID, token,
				"SELECT count(*) FROM _change_log WHERE ddl_subtype <> '' AND object_name = 'loaves'"); got != 1 {
				t.Errorf("%v changes logged under loaves, want 1", got)
			}
			for _, step := range []struct{ action, want string }{
				{"", tc.after}, {"undo", before}, {"redo", tc.after}, {"undo", before},
			} {
				if step.action != "" {
					mustReverse(t, router, bdbID, token, step.action)
				}
				if got := tableSQL(t, router, bdbID, token); got != step.want {
					t.Errorf("tables after %q = %s, want %s", step.action, got, step.want)
				}
			}
			if got := countQuery(t, router, bdbID, token, "SELECT sum(qty) FROM loaves"); got != 8 {
				t.Errorf("sum of the quantities = %v, want 8", got)
			}
		})
	}
}

// TestAlterTable_UndoOfANameLoggedInAnotherCase checks that a change logged under a name in another case can be undone.
func TestAlterTable_UndoOfANameLoggedInAnotherCase(t *testing.T) {
	truncateAll(t)
	router, client := setupStackWithOptions(t, stackOptions{})
	bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token, "CREATE TABLE loaves (id INTEGER PRIMARY KEY)",
		"ALTER TABLE loaves ADD COLUMN note TEXT")
	databaseID := databaseIDForBdb(t, bdbID)
	if _, err := client.ExecuteInternal(t.Context(), databaseID,
		"UPDATE _change_log SET object_name = 'LOAVES' WHERE ddl_subtype <> ''", nil); err != nil {
		t.Fatalf("renaming the logged table: %v", err)
	}
	mustReverse(t, router, bdbID, token, "undo")
	if got := tableSQL(t, router, bdbID, token); got != "loaves(id)" {
		t.Errorf("tables after the undo = %s, want loaves(id)", got)
	}
}

// TestAlterTable_AddColumn_WithACheck checks that a column with a CHECK can be added, that the rows already there must
// pass it, and that undo and redo work on it.
func TestAlterTable_AddColumn_WithACheck(t *testing.T) {
	router, bdbID, token := setupLoaves(t)
	schemaOK(t, router, bdbID, token,
		"ALTER TABLE loaves ADD COLUMN grams INTEGER NOT NULL DEFAULT 500 CHECK (grams > 0)")
	mustReverse(t, router, bdbID, token, "undo")
	mustReverse(t, router, bdbID, token, "redo")
	for _, tc := range []struct{ path, sql string }{
		{"data", "UPDATE loaves SET grams = 0"},
		{"schema", "ALTER TABLE loaves ADD COLUMN crust TEXT DEFAULT 'thin' CHECK (crust = 'thick')"},
	} {
		status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, tc.path), token,
			map[string]string{"sql": tc.sql})
		if want := "CHECK constraint failed"; status != http.StatusUnprocessableEntity ||
			!strings.Contains(fmt.Sprint(body["error"]), want) {
			t.Errorf("%s = %d %v, want 422 with %q", tc.sql, status, body["error"], want)
		}
	}
}

// TestSchema_ReportsNoRowCount checks that a schema change that follows a write doesn't answer with the write's count.
func TestSchema_ReportsNoRowCount(t *testing.T) {
	router, bdbID, token := setupLoaves(t)
	status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
		map[string]string{"sql": "DROP TABLE loaves"})
	_, hasRowID := body["last_insert_row_id"]
	if status != http.StatusOK || body["affected_row_count"] != 0.0 || hasRowID {
		t.Errorf("DROP TABLE = %d %v, want 200, no affected row and no inserted row id", status, body)
	}
}
