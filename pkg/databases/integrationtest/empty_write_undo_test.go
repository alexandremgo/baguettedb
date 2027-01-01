//go:build integration

package integrationtest

import (
	"net/http"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/quota"
	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// TestChange_UndoRedo_AfterEmptyWrites checks that writes that change no row leave the undo and the redo as they were.
// The bdb keeps the last 2 changes to undo, so an empty write that took a place would push one of them out.
func TestChange_UndoRedo_AfterEmptyWrites(t *testing.T) {
	for _, tc := range []struct{ name, undo, redo string }{
		{"own changes", "undo", "redo"},
		{"changes of anyone", "undo/anyone", "redo/anyone"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			truncateAll(t)
			router, _ := setupStackWithOptions(t, stackOptions{resolver: quota.Fixed(quota.Limits{
				SnapshotMaxRows: 100, UndoStackMaxSize: 2, MaxStatementsPerRequest: 10, MaxRowsPerRequest: 100,
			})})
			bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
			schemaOK(t, router, bdbID, token, "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)")
			write := func(sql string) {
				t.Helper()
				if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
					map[string]string{"sql": sql}); status != http.StatusOK {
					t.Fatalf("%s = %d %v, want 200", sql, status, body)
				}
			}
			const emptyWrite = "UPDATE loaves SET name = 'oat' WHERE id = 9999"

			write("INSERT INTO loaves (name) VALUES ('rye')")
			write("INSERT INTO loaves (name) VALUES ('spelt')")
			for _, step := range []struct {
				action string
				want   float64 // loaves left after the two reversals
			}{{tc.undo, 0}, {tc.redo, 2}} {
				write(emptyWrite)
				mustReverse(t, router, bdbID, token, step.action)
				write(emptyWrite)
				mustReverse(t, router, bdbID, token, step.action)
				if got := countQuery(t, router, bdbID, token, "SELECT count(*) FROM loaves"); got != step.want {
					t.Errorf("loaves after two %s = %v, want %v", step.action, got, step.want)
				}
			}
		})
	}
}

// TestData_BatchID_OnlyWhenRowsChanged checks that a write answers with a batch_id when it changed a row, and without
// one when it changed none: there is then no change to list or to revert.
func TestData_BatchID_OnlyWhenRowsChanged(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	bdbID, token := uuid.New().String(), userToken(t, uuid.New().String())
	schemaOK(t, router, bdbID, token, "CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)")
	for _, tc := range []struct {
		sql  string
		want bool
	}{
		{"INSERT INTO loaves (name) VALUES ('rye')", true},
		{"UPDATE loaves SET name = 'oat' WHERE id = 9999", false},
		{"DELETE FROM loaves WHERE id = 9999", false},
		{"INSERT INTO loaves (name) SELECT 'corn' WHERE false", false},
		{"DELETE FROM loaves WHERE id = 9999; UPDATE loaves SET name = 'spelt'", true},
	} {
		status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(bdbID, "data"), token,
			map[string]string{"sql": tc.sql})
		if _, got := body["batch_id"]; status != http.StatusOK || got != tc.want {
			t.Errorf("%s = %d %v, want 200 and a batch_id: %v", tc.sql, status, body, tc.want)
		}
	}
}
