//go:build integration

package integrationtest

import (
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestMCP_Rows_Values checks the exact answer of execute_query: the column names and declared types once, then each
// row as a list of plain values. It covers each kind of value, computed columns, a name used twice and no rows.
func TestMCP_Rows_Values(t *testing.T) {
	truncateAll(t)
	userID, bdbID := uuid.New().String(), uuid.New().String()
	c := setupMCPClient(t, userID)
	toolText(t, c, "execute_schema", map[string]any{
		"bdb_id": bdbID, "sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT, price REAL)",
	})
	toolText(t, c, "execute_data", map[string]any{
		"bdb_id": bdbID, "sql": "INSERT INTO loaves (name, price) VALUES ('Baguette', 1.2), ('Rye', NULL)",
	})

	tests := []struct{ name, sql, want string }{
		{
			"declared columns", "SELECT id, name, price FROM loaves ORDER BY id",
			`{"columns":["id","name","price"],"types":["INTEGER","TEXT","REAL"],` +
				`"rows":[[1,"Baguette",1.2],[2,"Rye",null]],"affected_row_count":0}`,
		},
		{
			"computed columns", "SELECT 9007199254740993 AS big, x'00ff' AS bytes, '3' AS digit",
			`{"columns":["big","bytes","digit"],"types":["","",""],` +
				`"rows":[[9007199254740993,"AP8=","3"]],"affected_row_count":0}`,
		},
		{
			"a name used twice", "SELECT 'Rye' AS name, 'Camille' AS name",
			`{"columns":["name","name"],"types":["",""],"rows":[["Rye","Camille"]],"affected_row_count":0}`,
		},
		{
			"infinity", "SELECT 9e999 AS most, -9e999 AS least",
			`{"columns":["most","least"],"types":["",""],"rows":[["Infinity","-Infinity"]],"affected_row_count":0}`,
		},
		{
			"no rows", "SELECT name FROM loaves WHERE id = 9",
			`{"columns":["name"],"types":["TEXT"],"rows":[],"affected_row_count":0}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := toolText(t, c, "execute_query", map[string]any{"bdb_id": bdbID, "sql": tt.sql}); got != tt.want {
				t.Errorf("execute_query %q =\n%s\nwant\n%s", tt.sql, got, tt.want)
			}
		})
	}
}

// TestMCP_Rows_OtherTools checks that the other tools that return rows answer in the same shape as execute_query: a
// paginated view, and a write and an action with RETURNING. A write that returns no rows answers empty lists.
func TestMCP_Rows_OtherTools(t *testing.T) {
	truncateAll(t)
	userID, bdbID := uuid.New().String(), uuid.New().String()
	c := setupMCPClient(t, userID)
	created := toolText(t, c, "execute_schema", map[string]any{
		"bdb_id": bdbID, "sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
	})
	if !strings.HasPrefix(created, `{"columns":[],"types":[],"rows":[],`) {
		t.Errorf("execute_schema = %s, want empty lists", created)
	}

	returned := toolText(t, c, "execute_data", map[string]any{
		"bdb_id": bdbID, "sql": "INSERT INTO loaves (name) VALUES ('Baguette'), ('Rye') RETURNING id, name",
	})
	if !strings.HasPrefix(returned, `{"columns":["id","name"],"types":["INTEGER","TEXT"],`+
		`"rows":[[1,"Baguette"],[2,"Rye"]],"affected_row_count":2,`) {
		t.Errorf("execute_data with RETURNING = %s, want both rows as lists", returned)
	}

	toolText(t, c, "create_formula", map[string]any{
		"bdb_id": bdbID, "name": "loaf-pages", "description": "Loaves a page at a time",
		"sql": "SELECT rowid AS rowid, name FROM loaves WHERE rowid > :cursor ORDER BY rowid LIMIT :limit",
		"params": []any{
			map[string]any{"name": "cursor", "type": "integer", "source": "pagination"},
			map[string]any{"name": "limit", "type": "integer", "source": "pagination"},
		},
	})
	page := toolText(t, c, "run_view_formula", map[string]any{
		"bdb_id": bdbID, "ref": "loaf-pages", "params": map[string]any{"limit": 1},
	})
	wantPage := `{"columns":["rowid","name"],"types":["INTEGER","TEXT"],"rows":[[1,"Baguette"]],` +
		`"affected_row_count":0,"statement_count":1,"pagination":{"has_more":true,"next_cursor":1}}`
	if page != wantPage {
		t.Errorf("run_view_formula =\n%s\nwant\n%s", page, wantPage)
	}

	toolText(t, c, "create_formula", map[string]any{
		"bdb_id": bdbID, "name": "add-loaf", "description": "Adds a loaf",
		"sql":    "INSERT INTO loaves (name) VALUES (:name) RETURNING id, name",
		"params": []any{map[string]any{"name": "name", "type": "text", "source": "prompt"}},
	})
	added := toolText(t, c, "run_action_formula", map[string]any{
		"bdb_id": bdbID, "ref": "add-loaf", "params": map[string]any{"name": "Brioche"},
	})
	if !strings.HasPrefix(added, `{"columns":["id","name"],"types":["INTEGER","TEXT"],"rows":[[3,"Brioche"]],`) {
		t.Errorf("run_action_formula with RETURNING = %s, want the new row as a list", added)
	}
}

// TestMCP_Infinity_WriteReturning checks that a write returning an infinite value answers the row that it saved, not
// an error that would invite the agent to write it again.
func TestMCP_Infinity_WriteReturning(t *testing.T) {
	truncateAll(t)
	userID, bdbID := uuid.New().String(), uuid.New().String()
	c := setupMCPClient(t, userID)
	toolText(t, c, "execute_schema", map[string]any{
		"bdb_id": bdbID, "sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, weight REAL)",
	})

	returned := toolText(t, c, "execute_data", map[string]any{
		"bdb_id": bdbID, "sql": "INSERT INTO loaves (weight) VALUES (9e999) RETURNING id, weight",
	})
	if !strings.Contains(returned, `"rows":[[1,"Infinity"]]`) {
		t.Errorf("execute_data returning infinity = %s, want the saved row", returned)
	}
	if count := queryCell(t, c, bdbID, "SELECT COUNT(*) FROM loaves"); count != float64(1) {
		t.Errorf("loaves = %v, want the row saved once", count)
	}
}

// TestInfinity_ChangedRows checks that the old and new values of a changed row name infinity, in the answer of a write
// and in list_changes, reduced or whole, over MCP and over REST.
func TestInfinity_ChangedRows(t *testing.T) {
	truncateAll(t)
	userID, bdbID := uuid.New().String(), uuid.New().String()
	c := setupMCPClient(t, userID)
	toolText(t, c, "execute_schema", map[string]any{
		"bdb_id": bdbID, "sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, weight REAL)",
	})
	oneAffectedRow(t, c, bdbID, "INSERT INTO loaves (weight) VALUES (9e999)")

	// wantValues fails the test unless row went from infinity to negative infinity.
	wantValues := func(name string, row map[string]any) {
		t.Helper()
		oldValues, _ := row["old_values"].(map[string]any)
		newValues, _ := row["new_values"].(map[string]any)
		if oldValues["weight"] != "Infinity" || newValues["weight"] != "-Infinity" {
			t.Errorf("%s = %v, want the weight to go from Infinity to -Infinity", name, row)
		}
	}
	// lastChange returns the newest change of a listing.
	lastChange := func(listed map[string]any) map[string]any {
		t.Helper()
		batches, _ := listed["batches"].([]any)
		if len(batches) == 0 {
			t.Fatalf("listing = %v, want at least one batch", listed)
		}
		entries, _ := batches[0].(map[string]any)["entries"].([]any)
		if len(entries) != 1 {
			t.Fatalf("newest batch = %v, want one change", batches[0])
		}
		return entries[0].(map[string]any)
	}

	wantValues("execute_data", oneAffectedRow(t, c, bdbID, "UPDATE loaves SET weight = -9e999"))
	reduced := lastChange(parseToolJSON(t, callTool(t, c, "list_changes", map[string]any{"bdb_id": bdbID})))
	wantValues("list_changes", reduced)
	wantValues("list_changes of one batch", lastChange(parseToolJSON(t, callTool(t, c, "list_changes", map[string]any{
		"bdb_id": bdbID, "batch_id": reduced["batch_id"],
	}))))

	router, token := setupRouter(t), userToken(t, userID)
	restBdbID := uuid.New().String()
	status, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(restBdbID, "schema"), token,
		map[string]string{"sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, weight REAL)"})
	if status != http.StatusOK {
		t.Fatalf("creating the table over REST = %d %v, want 200", status, resp)
	}
	var written map[string]any
	for _, sql := range []string{"INSERT INTO loaves (weight) VALUES (9e999)", "UPDATE loaves SET weight = -9e999"} {
		_, written = testutil.DoRequest(t, router, http.MethodPost, dbPath(restBdbID, "data"), token,
			map[string]string{"sql": sql})
	}
	affected, _ := written["affected_rows"].([]any)
	if len(affected) != 1 {
		t.Fatalf("REST update = %v, want one affected row", written)
	}
	wantValues("REST update", affected[0].(map[string]any))
	_, listed := testutil.DoRequest(t, router, http.MethodGet, dbPath(restBdbID, "changes"), token, nil)
	wantValues("REST changes", lastChange(listed))
}

// TestREST_Infinity checks that a query and a view with infinite values answer their rows, each infinite value as its
// name, with the type of a number.
func TestREST_Infinity(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	userID, bdbID := uuid.New().String(), uuid.New().String()
	token := userToken(t, userID)
	const sql = "SELECT 9e999 AS most, -9e999 AS least"

	status, created := testutil.DoRequest(t, router, http.MethodPost, formulasPath(bdbID, ""), token, map[string]any{
		"name": "extremes", "description": "The two infinities", "sql": sql,
	})
	if status != http.StatusCreated {
		t.Fatalf("creating the view = %d %v, want 201", status, created)
	}
	for name, request := range map[string]struct {
		path string
		body map[string]any
	}{
		"query": {dbPath(bdbID, "query"), map[string]any{"sql": sql}},
		"view":  {formulasPath(bdbID, "extremes") + "/run", map[string]any{}},
	} {
		status, resp := testutil.DoRequest(t, router, http.MethodPost, request.path, token, request.body)
		rows, _ := resp["rows"].([]any)
		if status != http.StatusOK || len(rows) != 1 {
			t.Errorf("%s with infinity = %d %v, want one row", name, status, resp)
			continue
		}
		for i, want := range []string{"Infinity", "-Infinity"} {
			cell, _ := rows[0].([]any)[i].(map[string]any)
			if cell["value"] != want || cell["type"] != "float" {
				t.Errorf("%s column %d = %v, want the float %s", name, i+1, cell, want)
			}
		}
	}
}
