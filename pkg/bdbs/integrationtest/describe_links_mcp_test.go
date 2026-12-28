//go:build integration

package integrationtest

import (
	"context"
	"maps"
	"testing"

	"github.com/google/uuid"

	bdbsmcp "github.com/alexandremgo/baguettedb/pkg/bdbs/mcp"
	"github.com/alexandremgo/baguettedb/pkg/common/apptypes"
	"github.com/alexandremgo/baguettedb/pkg/common/authz"
)

// TestMCP_DescribeBdb_LinksViews checks that describe_bdb gives the link of each view that has a page in the web app,
// none for an action or an attached view, and that it asks for the app's address on every call: the links go once the
// app does.
func TestMCP_DescribeBdb_LinksViews(t *testing.T) {
	truncateAll(t)
	userID := uuid.New()
	dbApp := &mockDatabasesApp{formulas: []apptypes.Formula{
		{ID: "f1", Name: "loaves", Kind: "view"},
		{ID: "f2", Name: "loaf-detail", Kind: "view", AttachedToFormulaID: "f1"},
		{ID: "f3", Name: "bake", Kind: "action"},
	}}
	appURL := "https://bakery.test"
	c, bdbSvc := setupMCPClientWithOptions(t, userID.String(), dbApp, nil,
		bdbsmcp.Options{AppURL: func() string { return appURL }})
	bdb, err := bdbSvc.CreateBdb(context.Background(), userID, []authz.Role{authz.RoleUser}, "Bakery", "")
	if err != nil {
		t.Fatalf("creating bdb: %v", err)
	}

	// links returns the url of each formula that has one, by formula name.
	links := func() map[string]any {
		t.Helper()
		result := callTool(t, c, "describe_bdb", map[string]any{"bdb_id": bdb.ID.String()})
		if result.IsError {
			t.Fatalf("describe_bdb: %v", result.Content)
		}
		out := map[string]any{}
		formulas, _ := parseToolJSON(t, result)["formulas"].([]any)
		for _, raw := range formulas {
			f, _ := raw.(map[string]any)
			if link, ok := f["url"]; ok {
				out[f["name"].(string)] = link
			}
		}
		return out
	}
	want := map[string]any{"loaves": "https://bakery.test/bdbs/" + bdb.ID.String() + "?view=f1"}
	if got := links(); !maps.Equal(got, want) {
		t.Errorf("links = %v, want %v", got, want)
	}
	appURL = ""
	if got := links(); len(got) != 0 {
		t.Errorf("links without a web app = %v, want none", got)
	}
}
