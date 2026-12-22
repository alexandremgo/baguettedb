//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestChange_UndoRedo_Infinity checks that an insert, an update and a delete of infinite values can each be undone and
// redone, and that the row gets the number back, not the text the change log writes for it. The column has no declared
// type, so SQLite does not turn such a text back into a number.
func TestChange_UndoRedo_Infinity(t *testing.T) {
	const infinity, negative, none = "Infinity real", "-Infinity real", ""
	tests := []struct {
		name         string
		seed         string
		change       string
		before, want string
	}{
		{"insert", "", "INSERT INTO loaves (weight) VALUES (9e999)", none, infinity},
		{
			"update", "INSERT INTO loaves (weight) VALUES (9e999)", "UPDATE loaves SET weight = -9e999",
			infinity, negative,
		},
		{"delete", "INSERT INTO loaves (weight) VALUES (-9e999)", "DELETE FROM loaves", negative, none},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			truncateAll(t)
			router := setupRouter(t)
			userID, bdbID := uuid.New().String(), uuid.New().String()
			token := userToken(t, userID)

			// post sends a request that must succeed and returns its answer.
			post := func(path, sql string) map[string]any {
				t.Helper()
				status, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, path), token,
					map[string]string{"sql": sql})
				if status != http.StatusOK {
					t.Fatalf("%s %q = %d %v, want 200", path, sql, status, resp)
				}
				return resp
			}
			// wantWeight fails the test unless the only loaf has this weight and type, or there is no loaf for "".
			wantWeight := func(step, want string) {
				t.Helper()
				rows, _ := post("query", "SELECT weight, typeof(weight) FROM loaves")["rows"].([]any)
				got := none
				if len(rows) == 1 {
					values := extractRowValues(t, rows[0])
					weight, _ := values[0].(string)
					storage, _ := values[1].(string)
					got = weight + " " + storage
				}
				if len(rows) > 1 || got != want {
					t.Errorf("weight after the %s = %q in %d rows, want %q", step, got, len(rows), want)
				}
			}

			post("schema", "CREATE TABLE loaves (id INTEGER PRIMARY KEY, weight)")
			if tt.seed != "" {
				post("data", tt.seed)
			}
			post("data", tt.change)
			wantWeight("change", tt.want)
			post("changes/undo", "")
			wantWeight("undo", tt.before)
			post("changes/redo", "")
			wantWeight("redo", tt.want)
		})
	}
}
