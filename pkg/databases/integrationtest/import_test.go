//go:build integration

package integrationtest

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/authz"
	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
	"github.com/alexandremgo/baguettedb/pkg/databases/service"
)

// importServiceFor returns the import service of the stack the test set up last.
func importServiceFor(t *testing.T) *service.ImportService {
	t.Helper()
	v, ok := stackBackings.Load(t)
	if !ok {
		t.Fatal("no stack backing; call a setupRouter/setupStack helper first")
	}
	return v.(*stackTestBacking).importSvc
}

// TestImportDatabase checks the databases app's import of an export: the owner installs it as a new bdb's database,
// which then serves the exported rows and records its writes in the change log. It refuses a bdb that already holds a
// table, a file larger than a bdb's database may be, and an editor of the bdb, as only its owner may replace its
// database.
func TestImportDatabase(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ctx := context.Background()
	ownerID := uuid.New()
	token := userToken(t, ownerID.String())
	sourceID := uuid.New().String()
	seedTable(t, router, sourceID, token, 3)
	rr := doExportRequest(t, router, sourceID, token)
	if rr.Code != http.StatusOK {
		t.Fatalf("export status = %d, body: %s", rr.Code, rr.Body.String())
	}
	export, passphrase := rr.Body.Bytes(), rr.Header().Get("X-Baguettedb-Export-Key")
	imports := importServiceFor(t)

	targetID := uuid.New()
	if err := imports.ImportDatabase(ctx, ownerID, targetID, bytes.NewReader(export), passphrase); err != nil {
		t.Fatalf("ImportDatabase into a new bdb: %v", err)
	}
	status, resp := testutil.DoRequest(t, router, http.MethodPost, dbPath(targetID.String(), "query"), token,
		map[string]string{"sql": "SELECT count(*) AS n FROM t"})
	if rows, _ := resp["rows"].([]any); status != http.StatusOK || len(rows) != 1 {
		t.Fatalf("counting the imported rows = %d %v", status, resp)
	} else if cell, _ := rows[0].([]any)[0].(map[string]any); cell["value"] != float64(3) {
		t.Errorf("imported rows = %v, want 3", cell)
	}
	status, resp = testutil.DoRequest(t, router, http.MethodPost, dbPath(targetID.String(), "data"), token,
		map[string]string{"sql": "INSERT INTO t (v) VALUES ('after')"})
	if status != http.StatusOK {
		t.Fatalf("writing to the imported database = %d %v", status, resp)
	}

	sourceUUID := uuid.MustParse(sourceID)
	tooLarge := bytes.NewReader(make([]byte, 10*1024*1024+1))
	for _, tc := range []struct {
		name  string
		bdbID uuid.UUID
		src   *bytes.Reader
		want  error
	}{
		{"a bdb holding a table", sourceUUID, bytes.NewReader(export), domain.ErrImportTargetNotEmpty},
		{"a file past the size limit", uuid.New(), tooLarge, domain.ErrImportTooLarge},
	} {
		if err := imports.ImportDatabase(ctx, ownerID, tc.bdbID, tc.src, passphrase); !errors.Is(err, tc.want) {
			t.Errorf("ImportDatabase of %s = %v, want %v", tc.name, err, tc.want)
		}
	}

	setupRouterWithRole(t, authz.BdbRoleEditor)
	err := importServiceFor(t).ImportDatabase(ctx, uuid.New(), uuid.New(), bytes.NewReader(export), passphrase)
	if !errors.Is(err, domain.ErrAccessDenied) {
		t.Errorf("ImportDatabase as an editor = %v, want ErrAccessDenied", err)
	}
}

// TestImportDatabase_AddsBackTriggerGuards checks the round trip of a guarded trigger: the export carries it without
// NOT replaying(), the import puts the condition back, and the imported bdb's redo of a delete the trigger logged
// leaves one log row.
func TestImportDatabase_AddsBackTriggerGuards(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ctx := context.Background()
	ownerID := uuid.New()
	token := userToken(t, ownerID.String())
	sourceID := uuid.New().String()
	schemaOK(t, router, sourceID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE TABLE loaf_log (id INTEGER PRIMARY KEY, note TEXT)",
		"CREATE TRIGGER loaves_log AFTER DELETE ON loaves BEGIN "+
			"INSERT INTO loaf_log (note) VALUES ('removed ' || old.name); END",
	)
	guarded := triggerSQL(t, router, sourceID, token, "loaves_log")
	if !strings.Contains(guarded, "NOT replaying()") {
		t.Fatalf("source trigger = %q, want it guarded", guarded)
	}

	rr := doExportRequest(t, router, sourceID, token)
	if rr.Code != http.StatusOK {
		t.Fatalf("export status = %d, body: %s", rr.Code, rr.Body.String())
	}
	targetID := uuid.New()
	if err := importServiceFor(t).ImportDatabase(ctx, ownerID, targetID, bytes.NewReader(rr.Body.Bytes()),
		rr.Header().Get("X-Baguettedb-Export-Key")); err != nil {
		t.Fatalf("ImportDatabase: %v", err)
	}
	target := targetID.String()
	if got := triggerSQL(t, router, target, token, "loaves_log"); got != guarded {
		t.Errorf("imported trigger =\n%s\nwant the source's\n%s", got, guarded)
	}

	testutil.DoRequest(t, router, http.MethodPost, dbPath(target, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves (name) VALUES ('rye')"})
	testutil.DoRequest(t, router, http.MethodPost, dbPath(target, "data"), token,
		map[string]string{"sql": "DELETE FROM loaves WHERE name = 'rye'"})
	for _, step := range []string{"changes/undo", "changes/redo"} {
		if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(target, step), token,
			nil); status != http.StatusOK {
			t.Fatalf("%s status = %d (body: %v)", step, status, body)
		}
	}
	if c := countQuery(t, router, target, token, "SELECT COUNT(*) FROM loaf_log"); c != 1 {
		t.Errorf("loaf_log after undo then redo in the imported bdb = %v, want 1", c)
	}
}

// TestImportDatabase_FullTextIndexStaysWritable checks that importing a bdb with a full-text index installs change-log
// triggers only on its ordinary tables, none on the index's shadow tables, so a write that updates the index goes
// through and the index finds it.
func TestImportDatabase_FullTextIndexStaysWritable(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ctx := context.Background()
	ownerID := uuid.New()
	token := userToken(t, ownerID.String())
	sourceID := uuid.New().String()
	schemaOK(t, router, sourceID, token,
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE VIRTUAL TABLE loaves_fts USING fts5(name, content='loaves', content_rowid='id')",
		"CREATE TRIGGER loaves_fts_ai AFTER INSERT ON loaves BEGIN "+
			"INSERT INTO loaves_fts(rowid, name) VALUES (new.id, new.name); END",
	)
	testutil.DoRequest(t, router, http.MethodPost, dbPath(sourceID, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves (name) VALUES ('rye')"})

	rr := doExportRequest(t, router, sourceID, token)
	if rr.Code != http.StatusOK {
		t.Fatalf("export status = %d, body: %s", rr.Code, rr.Body.String())
	}
	targetID := uuid.New()
	if err := importServiceFor(t).ImportDatabase(ctx, ownerID, targetID, bytes.NewReader(rr.Body.Bytes()),
		rr.Header().Get("X-Baguettedb-Export-Key")); err != nil {
		t.Fatalf("ImportDatabase: %v", err)
	}
	target := targetID.String()

	if c := countQuery(t, router, target, token, "SELECT COUNT(*) FROM sqlite_master "+
		`WHERE type = 'trigger' AND name LIKE '\_change\_log\_loaves\_fts\_%' ESCAPE '\'`); c != 0 {
		t.Errorf("change-log triggers on the index's shadow tables = %v, want none", c)
	}
	if c := countQuery(t, router, target, token, "SELECT COUNT(*) FROM sqlite_master "+
		`WHERE type = 'trigger' AND name LIKE '\_change\_log\_loaves\_after\_%' ESCAPE '\'`); c != 3 {
		t.Errorf("change-log triggers on loaves = %v, want 3", c)
	}
	if status, body := testutil.DoRequest(t, router, http.MethodPost, dbPath(target, "data"), token,
		map[string]string{"sql": "INSERT INTO loaves (name) VALUES ('spelt')"}); status != http.StatusOK {
		t.Fatalf("writing to the imported bdb = %d %v", status, body)
	}
	if c := countQuery(t, router, target, token,
		"SELECT COUNT(*) FROM loaves_fts WHERE loaves_fts MATCH 'rye OR spelt'"); c != 2 {
		t.Errorf("index hits after the write = %v, want both loaves", c)
	}
}
