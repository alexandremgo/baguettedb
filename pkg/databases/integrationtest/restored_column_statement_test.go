//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestChange_UndoDropColumn_ShowsItsWholeDefinition checks that the change history shows a restored column with all its
// constraints, and that the statement it shows is valid SQL.
func TestChange_UndoDropColumn_ShowsItsWholeDefinition(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token, `CREATE TABLE loaves (
		id INTEGER PRIMARY KEY,
		flour TEXT NOT NULL DEFAULT 'rye, dark' COLLATE NOCASE CHECK (flour IN ('rye, dark', 'spelt')), -- the main one
		qty INTEGER
	)`, "ALTER TABLE loaves DROP COLUMN flour")
	mustReverse(t, router, bdbID, token, "undo")

	_, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "query"), token, map[string]string{
		"sql": "SELECT ddl_statement FROM _change_log ORDER BY id DESC LIMIT 1"})
	shown := extractRowValues(t, resp["rows"].([]any)[0])[0].(string)
	want := `ALTER TABLE "loaves" ADD COLUMN "flour" TEXT NOT NULL DEFAULT 'rye, dark' COLLATE NOCASE ` +
		`CHECK (flour IN ('rye, dark', 'spelt'))`
	if shown != want {
		t.Errorf("statement shown =\n%s\nwant\n%s", shown, want)
	}
	schemaOK(t, router, bdbID, token, "ALTER TABLE loaves DROP COLUMN flour", shown)
}
