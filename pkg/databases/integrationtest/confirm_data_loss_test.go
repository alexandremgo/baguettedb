//go:build integration

package integrationtest

import (
	"fmt"
	"maps"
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
	const loavesLost = "[map[row_count:5 saved_rows:3 table_name:loaves]]"
	for _, tc := range []struct {
		name, sql, want string
		left            float64 // loaves with a flour once the drop is confirmed and undone
	}{
		{"table", "DROP TABLE loaves", loavesLost, 3},
		{"column", "ALTER TABLE loaves DROP COLUMN flour",
			"[map[column:flour row_count:5 saved_rows:3 table_name:loaves]]", 3},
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
			if got := fmt.Sprint(body["data_loss"]); status != http.StatusOK || got != tc.want {
				t.Fatalf("confirmed = %d %v, want 200 with the loss %s", status, body, tc.want)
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
	args["confirm_data_loss"] = "true"
	r := callTool(t, c, "execute_schema", args)
	if text := r.Content[0].(mcp.TextContent).Text; !r.IsError ||
		!strings.Contains(text, `must be true or false, got "true"`) {
		t.Errorf("confirming with a text = %q, want an error saying what is expected", text)
	}
	args["confirm_data_loss"] = true
	r = callTool(t, c, "execute_schema", args)
	if r.IsError {
		t.Fatalf("confirmed drop failed: %v", r.Content)
	}
	if got, want := fmt.Sprint(parseToolJSON(t, r)["data_loss"]), `[2 of the 5 rows of table "loaves"]`; got != want {
		t.Errorf("data_loss of the confirmed drop = %s, want %s", got, want)
	}
	if got := countQuery(t, router, bdbID, token,
		"SELECT count(*) FROM sqlite_master WHERE name = 'loaves'"); got != 0 {
		t.Error("the table is still there after the confirmed drop")
	}
}

// TestReversal_DataLoss_NeedsConfirmation checks that an undo or a revert that drops more rows than can be restored is
// refused until it is confirmed, and that redoing it then says what is missing.
func TestReversal_DataLoss_NeedsConfirmation(t *testing.T) {
	for _, tc := range []struct{ name, sql, count, lost, missing string }{
		{"added column", "ALTER TABLE loaves ADD COLUMN grams INTEGER DEFAULT 500", "SELECT count(grams) FROM loaves",
			`dropping column "grams" of table "loaves" loses 2 of its 5 values`,
			"[map[column:grams row_count:5 saved_rows:3 table_name:loaves]]"},
		{"table created with its rows", "CREATE TABLE copies AS SELECT * FROM loaves", "SELECT count(*) FROM copies",
			`dropping table "copies" loses 2 of its 5 rows`,
			"[map[row_count:5 saved_rows:3 table_name:copies]]"},
	} {
		for _, reverse := range []string{"undo", "revert"} {
			t.Run(tc.name+", "+reverse, func(t *testing.T) {
				router, bdbID, _, token := setupSmallSnapshots(t)
				_, made := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
					map[string]string{"sql": tc.sql})
				path := dbPath(bdbID, "changes/undo")
				if reverse == "revert" {
					path = dbPath(bdbID, fmt.Sprintf("changes/batch/%v/revert", made["batch_id"]))
				}

				status, body := testutil.DoRequest(t, router, http.MethodPost, path, token, nil)
				message := fmt.Sprint(body["error"])
				if status != http.StatusConflict || !strings.Contains(message, tc.lost) {
					t.Fatalf("unconfirmed %s = %d %s, want 409 with %q", reverse, status, message, tc.lost)
				}
				if got := countQuery(t, router, bdbID, token, tc.count); got != 5 {
					t.Errorf("%s after the refusal = %v, want 5", tc.count, got)
				}

				status, body = testutil.DoRequest(t, router, http.MethodPost, path, token,
					map[string]bool{"confirm_data_loss": true})
				if status != http.StatusOK {
					t.Fatalf("confirmed %s = %d %v, want 200", reverse, status, body)
				}
				back := map[string]string{"undo": "redo", "revert": "undo"}[reverse]
				if got := fmt.Sprint(mustReverse(t, router, bdbID, token, back)["not_restored"]); got != tc.missing {
					t.Errorf("not_restored of the %s = %s, want %s", back, got, tc.missing)
				}
				if got := countQuery(t, router, bdbID, token, tc.count); got != 3 {
					t.Errorf("%s after the %s = %v, want 3", tc.count, back, got)
				}
			})
		}
	}
}

// TestReversal_DataLoss_EmptyColumn checks that dropping a column only counts the rows with a value in it: the undo of
// a column added empty asks for nothing, and the few values of a column all come back with its constraints.
func TestReversal_DataLoss_EmptyColumn(t *testing.T) {
	router, bdbID, _, token := setupSmallSnapshots(t)
	schemaOK(t, router, bdbID, token, "ALTER TABLE loaves ADD COLUMN note TEXT")
	mustReverse(t, router, bdbID, token, "undo")

	schemaOK(t, router, bdbID, token,
		"CREATE TABLE batches (id INTEGER PRIMARY KEY, note TEXT CHECK (length(note) < 9))")
	if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token, map[string]string{
		"sql": "INSERT INTO batches VALUES (1, NULL), (2, NULL), (3, NULL), (4, 'seeds'), (5, 'salt')",
	}); status != http.StatusOK {
		t.Fatalf("inserting the batches = %d %v, want 200", status, body)
	}
	schemaOK(t, router, bdbID, token, "ALTER TABLE batches DROP COLUMN note")
	if missing, ok := mustReverse(t, router, bdbID, token, "undo")["not_restored"]; ok {
		t.Errorf("not_restored = %v, want none", missing)
	}
	for sql, want := range map[string]float64{
		"SELECT count(*) FROM batches WHERE (id = 4 AND note = 'seeds') OR (id = 5 AND note = 'salt')": 2,
		"SELECT count(*) FROM batches WHERE note IS NULL":                                              3,
		"SELECT count(*) FROM sqlite_master WHERE name = 'batches' AND sql LIKE '%length(note) < 9%'":  1,
	} {
		if got := countQuery(t, router, bdbID, token, sql); got != want {
			t.Errorf("%s = %v, want %v", sql, got, want)
		}
	}
}

// TestListChanges_DataLoss checks that the change history shows the rows that each drop lost, still after an undo, and
// shows nothing on a drop that lost none.
func TestListChanges_DataLoss(t *testing.T) {
	router, bdbID, userID, token := setupSmallSnapshots(t)
	confirmed := func(sql string) {
		t.Helper()
		if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "schema"), token,
			map[string]any{"sql": sql, "confirm_data_loss": true}); status != http.StatusOK {
			t.Fatalf("%s = %d %v, want 200", sql, status, body)
		}
	}
	confirmed("ALTER TABLE loaves DROP COLUMN flour")
	confirmed("DROP TABLE ovens")
	confirmed("DROP TABLE loaves")
	mustReverse(t, router, bdbID, token, "undo")

	// losses returns the data_loss of each drop in a page of the history, by the statement of the drop.
	losses := func(page map[string]any) map[string]string {
		found := make(map[string]string)
		for _, b := range page["batches"].([]any) {
			for _, e := range b.(map[string]any)["entries"].([]any) {
				entry := e.(map[string]any)
				if loss, ok := entry["data_loss"]; ok {
					found[fmt.Sprint(entry["ddl_statement"])] = fmt.Sprint(loss)
				}
			}
		}
		return found
	}
	list := func(query string) map[string]any {
		t.Helper()
		status, page := testutil.DoRequest(t, router, http.MethodGet, dbPath(bdbID, "changes"+query), token, nil)
		if status != http.StatusOK {
			t.Fatalf("listing the changes = %d %v, want 200", status, page)
		}
		return page
	}
	want := map[string]string{
		"ALTER TABLE loaves DROP COLUMN flour": "map[column:flour row_count:5 saved_rows:3 table_name:loaves]",
		"DROP TABLE loaves":                    "map[row_count:5 saved_rows:3 table_name:loaves]",
	}
	if got := losses(list("")); !maps.Equal(got, want) {
		t.Errorf("losses = %v, want %v", got, want)
	}
	if got := losses(list("?table_name=ovens")); len(got) != 0 {
		t.Errorf("losses of the changes to the ovens = %v, want none", got)
	}

	c := startMCPClient(t, router, userID)
	want = map[string]string{
		"ALTER TABLE loaves DROP COLUMN flour": `2 of the 5 values of column "flour" of table "loaves"`,
		"DROP TABLE loaves":                    `2 of the 5 rows of table "loaves"`,
	}
	listed := parseToolJSON(t, callTool(t, c, "list_changes", map[string]any{"bdb_id": bdbID}))
	if got := losses(listed); !maps.Equal(got, want) {
		t.Errorf("losses in list_changes = %v, want %v", got, want)
	}
}

// TestReversal_InvalidBody checks that a reversal refuses a body it can't read rather than ignoring a confirmation.
func TestReversal_InvalidBody(t *testing.T) {
	router, bdbID, _, token := setupSmallSnapshots(t)
	status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "changes/undo"), token,
		map[string]string{"confirm_data_loss": "yes"})
	if status != http.StatusBadRequest {
		t.Errorf("undo with an invalid body = %d %v, want 400", status, body)
	}
}

// TestMCP_UndoRedo_DataLoss checks that the undo tool asks for a confirmation as execute_schema does, and that the redo
// says in words what is missing.
func TestMCP_UndoRedo_DataLoss(t *testing.T) {
	router, bdbID, userID, token := setupSmallSnapshots(t)
	schemaOK(t, router, bdbID, token, "ALTER TABLE loaves ADD COLUMN grams INTEGER DEFAULT 500")
	c := startMCPClient(t, router, userID)
	args := map[string]any{"bdb_id": bdbID}

	refused := callTool(t, c, "undo_last_change", args)
	if text := refused.Content[0].(mcp.TextContent).Text; !refused.IsError ||
		!strings.Contains(text, "loses 2 of its 5 values") || !strings.Contains(text, "confirm_data_loss: true") {
		t.Errorf("unconfirmed undo = %q, want an error with the loss and how to confirm", text)
	}
	if r := callTool(t, c, "undo_last_change",
		map[string]any{"bdb_id": bdbID, "confirm_data_loss": true}); r.IsError {
		t.Fatalf("confirmed undo failed: %v", r.Content)
	}
	want := `[2 of the 5 values of column "grams" of table "loaves"]`
	if got := fmt.Sprint(parseToolJSON(t, callTool(t, c, "redo_last_change", args))["not_restored"]); got != want {
		t.Errorf("not_restored of the redo = %s, want %s", got, want)
	}
}
