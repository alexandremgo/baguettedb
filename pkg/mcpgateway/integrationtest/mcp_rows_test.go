//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/mark3labs/mcp-go/mcp"
)

// TestMCP_Rows_Shape checks the exact answer of execute_query and run_view_formula through the gateway: the column
// names and declared types once, then each row as a list of plain values, with infinity as its name.
func TestMCP_Rows_Shape(t *testing.T) {
	truncateAll(t)
	userID, bdbID := uuid.New().String(), uuid.New().String()
	c, _, _ := setupGatewayMCPClient(t, userID)

	// text returns the text of the result of calling tool, failing the test when the tool answers with an error.
	text := func(tool string, args map[string]any) string {
		t.Helper()
		result := callTool(t, c, tool, args)
		if result.IsError || len(result.Content) == 0 {
			t.Fatalf("%s = %v, want a text answer", tool, result.Content)
		}
		content, _ := result.Content[0].(mcp.TextContent)
		return content.Text
	}
	const sql = "SELECT id, name, 9e999 AS weight FROM loaves"
	text("execute_schema", map[string]any{
		"bdb_id": bdbID, "sql": "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
	})
	text("execute_data", map[string]any{"bdb_id": bdbID, "sql": "INSERT INTO loaves (name) VALUES ('Baguette')"})
	text("create_formula", map[string]any{
		"bdb_id": bdbID, "name": "loaves", "description": "Every loaf", "sql": sql,
	})

	const want = `{"columns":["id","name","weight"],"types":["INTEGER","TEXT",""],"rows":[[1,"Baguette","Infinity"]],` +
		`"affected_row_count":0`
	if got := text("execute_query", map[string]any{"bdb_id": bdbID, "sql": sql}); got != want+"}" {
		t.Errorf("execute_query =\n%s\nwant\n%s}", got, want)
	}
	wantView := want + `,"statement_count":1}`
	if got := text("run_view_formula", map[string]any{"bdb_id": bdbID, "ref": "loaves"}); got != wantView {
		t.Errorf("run_view_formula =\n%s\nwant\n%s", got, wantView)
	}
}

// TestDataAPI_Infinity checks that a view with infinite values answers its row through the Data API, each infinite
// value as its name.
func TestDataAPI_Infinity(t *testing.T) {
	k := newKeyInstance(t)
	_, owner := k.user("owner")
	bdbID, _ := k.bdbWithFormulas(owner, "Notes", "all-notes")
	status, resp := k.do(http.MethodPost, "/api/databases/v1/bdbs/"+bdbID+"/formulas", owner, map[string]any{
		"name": "extremes", "description": "The two infinities", "sql": "SELECT 9e999 AS most, -9e999 AS least",
	})
	if status != http.StatusCreated {
		t.Fatalf("creating the view = %d %v, want 201", status, resp)
	}
	formulaID, _ := resp["id"].(string)
	_, key := k.createKey(owner, bdbID, "app", formulaID)

	status, resp, _ = k.dataCall(http.MethodPost, dataAPIPath(bdbID, "/formulas/"+formulaID+"/run"), key,
		map[string]any{}, nil)
	rows, _ := resp["rows"].([]any)
	if status != http.StatusOK || len(rows) != 1 {
		t.Fatalf("running the view = %d %v, want one row", status, resp)
	}
	if row, _ := rows[0].(map[string]any); row["most"] != "Infinity" || row["least"] != "-Infinity" {
		t.Errorf("row = %v, want Infinity and -Infinity", row)
	}
}
