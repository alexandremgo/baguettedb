//go:build integration

package integrationtest

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// manyRows sets up a bdb with the given tables, and returns its router, its id, a member's token and a function that
// posts SQL to one of its endpoints and gives the answer's status.
func manyRows(t *testing.T, tables ...string) (http.Handler, string, string, func(path, sql string) int) {
	t.Helper()
	truncateAll(t)
	router := setupRouter(t)
	bdbID := uuid.New().String()
	token := userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token, tables...)
	return router, bdbID, token, func(path, sql string) int {
		t.Helper()
		status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, path), token,
			map[string]string{"sql": sql})
		if status != http.StatusOK {
			t.Logf("%s %q = %d %v", path, sql, status, body)
		}
		return status
	}
}

// insertThousands runs insert, a SELECT of i from the numbers n, for each of the first count thousands.
func insertThousands(t *testing.T, post func(path, sql string) int, count int, insert string) {
	t.Helper()
	for k := range count {
		if post("data", fmt.Sprintf("WITH RECURSIVE n(i) AS (SELECT %d UNION ALL SELECT i + 1 FROM n WHERE i < %d) %s",
			k*1000+1, (k+1)*1000, insert)) != http.StatusOK {
			t.Fatal("inserting the rows failed")
		}
	}
}

// TestChange_UndoDropTable_ManyValues checks that a dropped table comes back when its rows hold more values than SQLite
// takes in one statement, even when a row references one that is inserted long after it.
func TestChange_UndoDropTable_ManyValues(t *testing.T) {
	router, bdbID, token, post := manyRows(t, "CREATE TABLE loaves (id INTEGER PRIMARY KEY, "+
		"follows INTEGER REFERENCES loaves(id), a TEXT, b TEXT, c TEXT, d TEXT, e TEXT, f TEXT, g TEXT, h TEXT)")
	insertThousands(t, post, 4, "INSERT INTO loaves SELECT i, NULL, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h' FROM n")
	post("data", "UPDATE loaves SET follows = 4000 WHERE id = 1")
	post("schema", "DROP TABLE loaves")

	mustReverse(t, router, bdbID, token, "undo")
	mustReverse(t, router, bdbID, token, "redo")
	mustReverse(t, router, bdbID, token, "undo")
	for sql, want := range map[string]float64{
		"SELECT count(*) FROM loaves WHERE a || h = 'ah'":       4000,
		"SELECT count(DISTINCT rowid) FROM loaves":              4000,
		"SELECT follows FROM loaves WHERE id = 1":               4000,
		"SELECT count(*) FROM loaves WHERE follows IS NOT NULL": 1,
	} {
		if got := countQuery(t, router, bdbID, token, sql); got != want {
			t.Errorf("%s after the undo = %v, want %v", sql, got, want)
		}
	}
}

// TestChange_UndoDropTable_ManyLinkedRows checks that the rows a dropped table took with it, through ON DELETE CASCADE,
// come back, leave and come back again when there are more of them than SQLite takes values in one statement.
func TestChange_UndoDropTable_ManyLinkedRows(t *testing.T) {
	router, bdbID, token, post := manyRows(t, "CREATE TABLE bakeries (id INTEGER PRIMARY KEY)",
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, bakery INTEGER REFERENCES bakeries(id) ON DELETE CASCADE, "+
			"a TEXT, b TEXT, c TEXT, d TEXT, e TEXT, f TEXT, g TEXT)")
	post("data", "INSERT INTO bakeries VALUES (1)")
	insertThousands(t, post, 4, "INSERT INTO loaves SELECT i, 1, 'a', 'b', 'c', 'd', 'e', 'f', 'g' FROM n")
	post("schema", "DROP TABLE bakeries")

	for _, step := range []struct {
		action string
		want   float64
	}{{"undo", 4000}, {"redo", 0}, {"undo", 4000}} {
		mustReverse(t, router, bdbID, token, step.action)
		if got := countQuery(t, router, bdbID, token, "SELECT count(bakery) FROM loaves"); got != step.want {
			t.Errorf("loaves after the %s = %v, want %v", step.action, got, step.want)
		}
	}
}

// TestChange_UndoDropTable_ManyValues_RefusesABrokenReference checks that a dropped table whose rows reference one
// deleted since is refused as a bad request, and that nothing of it stays.
func TestChange_UndoDropTable_ManyValues_RefusesABrokenReference(t *testing.T) {
	router, bdbID, token, post := manyRows(t, "CREATE TABLE bakeries (id INTEGER PRIMARY KEY)",
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, bakery INTEGER REFERENCES bakeries(id), a TEXT, b TEXT)")
	post("data", "INSERT INTO bakeries VALUES (1)")
	insertThousands(t, post, 9, "INSERT INTO loaves SELECT i, 1, 'a', 'b' FROM n")
	_, dropped := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
		map[string]string{"sql": "DROP TABLE loaves"})
	post("data", "DELETE FROM bakeries")

	revert := fmt.Sprintf("changes/batch/%s/revert", dropped["batch_id"])
	status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, revert), token, nil)
	if message := fmt.Sprint(body["error"]); status != http.StatusUnprocessableEntity ||
		!strings.Contains(message, "FOREIGN KEY constraint failed") {
		t.Errorf("reverting the drop = %d %s, want %d and the foreign key", status, message,
			http.StatusUnprocessableEntity)
	}
	if got := countQuery(t, router, bdbID, token,
		"SELECT count(*) FROM sqlite_master WHERE name = 'loaves'"); got != 0 {
		t.Error("the table is back after a refused revert, want it still dropped")
	}
	if post("data", "INSERT INTO bakeries VALUES (2)") != http.StatusOK {
		t.Error("a write after the refused revert failed, want the bdb usable")
	}
}
