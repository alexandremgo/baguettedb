//go:build integration

package integrationtest

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/mark3labs/mcp-go/mcp"

	"github.com/alexandremgo/baguettedb/pkg/common/quota"
	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// setupSmallSnapshots returns the router of a stack that saves at most 3 rows of a dropped table or column, with a bdb
// of 5 loaves and 3 ovens, its id, and its owner's id and token.
func setupSmallSnapshots(t *testing.T) (router chi.Router, bdbID, userID, token string) {
	t.Helper()
	truncateAll(t)
	router, _ = setupStackWithOptions(t, stackOptions{resolver: quota.Fixed(quota.Limits{
		SnapshotMaxRows: 3, UndoStackMaxSize: 50, MaxStatementsPerRequest: 10, MaxRowsPerRequest: 100,
	})})
	bdbID, userID = uuid.New().String(), uuid.New().String()
	token = userToken(t, userID)
	schemaOK(t, router, bdbID, token, "CREATE TABLE loaves (id INTEGER PRIMARY KEY, flour TEXT)",
		"CREATE TABLE ovens (id INTEGER PRIMARY KEY, heat INTEGER)")
	status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token, map[string]string{
		"sql": "INSERT INTO loaves VALUES (1, 'rye'), (2, 'rye'), (3, 'rye'), (4, 'rye'), (5, 'rye'); " +
			"INSERT INTO ovens VALUES (1, 200), (2, 220), (3, 240)"})
	if status != http.StatusOK {
		t.Fatalf("inserting the rows = %d %v, want 200", status, body)
	}
	return router, bdbID, userID, token
}

// TestSchema_DataLoss_NeedsConfirmation checks that a request that drops more rows than an undo restores is refused
// whole, with every loss it would cause, and goes through once confirmed.
func TestSchema_DataLoss_NeedsConfirmation(t *testing.T) {
	const loavesLost = "[map[restorable_rows:3 row_count:5 table_name:loaves]]"
	for _, tc := range []struct {
		name, sql, want string
		left            float64 // loaves with a flour once the drop is confirmed and undone
	}{
		{"table", "DROP TABLE loaves", loavesLost, 3},
		{"column", "ALTER TABLE loaves DROP COLUMN flour",
			"[map[column:flour restorable_rows:3 row_count:5 table_name:loaves]]", 3},
		{"with a drop that loses nothing", "DROP TABLE ovens; DROP TABLE loaves", loavesLost, 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			router, bdbID, _, token := setupSmallSnapshots(t)
			schema := func(body map[string]any) (int, map[string]any) {
				return testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token, body)
			}
			status, body := schema(map[string]any{"sql": tc.sql})
			if got := fmt.Sprint(body["data_loss"]); status != http.StatusConflict || got != tc.want {
				t.Fatalf("unconfirmed = %d %s, want 409 %s", status, got, tc.want)
			}
			if message := fmt.Sprint(body["error"]); !strings.Contains(message, "2 of") ||
				!strings.Contains(message, "confirm_data_loss") {
				t.Errorf("error = %q, want the rows lost and how to confirm", message)
			}
			for sql, want := range map[string]float64{
				"SELECT count(flour) FROM loaves": 5, "SELECT count(*) FROM ovens": 3,
				"SELECT count(*) FROM _change_log WHERE operation = 'DROP' OR ddl_subtype = 'DROP_COLUMN'": 0,
			} {
				if got := countQuery(t, router, bdbID, token, sql); got != want {
					t.Errorf("%s after the refusal = %v, want %v", sql, got, want)
				}
			}

			status, body = schema(map[string]any{"sql": tc.sql, "confirm_data_loss": true})
			if status != http.StatusOK {
				t.Fatalf("confirmed = %d %v, want 200", status, body)
			}
			mustReverse(t, router, bdbID, token, "undo")
			if got := countQuery(t, router, bdbID, token, "SELECT count(flour) FROM loaves"); got != tc.left {
				t.Errorf("loaves with a flour after the undo = %v, want %v", got, tc.left)
			}
		})
	}
}

// TestSchema_DataLoss_WithinTheLimit checks that dropping as many rows as an undo restores asks for nothing.
func TestSchema_DataLoss_WithinTheLimit(t *testing.T) {
	router, bdbID, _, token := setupSmallSnapshots(t)
	schemaOK(t, router, bdbID, token, "ALTER TABLE ovens DROP COLUMN heat", "DROP TABLE ovens")
}

// TestMCP_ExecuteSchema_DataLoss checks that execute_schema refuses a drop that loses rows, tells the agent to ask the
// user first, and runs it with confirm_data_loss.
func TestMCP_ExecuteSchema_DataLoss(t *testing.T) {
	router, bdbID, userID, token := setupSmallSnapshots(t)
	c := startMCPClient(t, router, userID)
	args := map[string]any{"bdb_id": bdbID, "sql": "DROP TABLE loaves"}

	refused := callTool(t, c, "execute_schema", args)
	text := refused.Content[0].(mcp.TextContent).Text
	for _, want := range []string{"loses 2 of its 5 rows for good", "Tell the user", "confirm_data_loss: true"} {
		if !refused.IsError || !strings.Contains(text, want) {
			t.Errorf("unconfirmed drop = %q (error %v), want an error with %q", text, refused.IsError, want)
		}
	}
	args["confirm_data_loss"] = true
	if r := callTool(t, c, "execute_schema", args); r.IsError {
		t.Fatalf("confirmed drop failed: %v", r.Content)
	}
	if got := countQuery(t, router, bdbID, token,
		"SELECT count(*) FROM sqlite_master WHERE name = 'loaves'"); got != 0 {
		t.Error("the table is still there after the confirmed drop")
	}
}
