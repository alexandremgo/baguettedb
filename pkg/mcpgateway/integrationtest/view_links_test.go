//go:build integration

package integrationtest

import (
	"testing"

	"github.com/alexandremgo/baguettedb/pkg/common/config"
	"github.com/alexandremgo/baguettedb/pkg/instance"
)

// TestDescribeBdb_LinksViewsThroughTheGateway checks that describe_bdb, called through the gateway, links a view to the
// web app at the configured address.
func TestDescribeBdb_LinksViewsThroughTheGateway(t *testing.T) {
	k := newKeyInstanceWith(t, instance.OAuth(true), func(cfg *config.Config) {
		cfg.AppBaseURL = "https://bakery.test"
	})
	_, owner := k.user("owner")
	bdbID, formulas := k.bdbWithFormulas(owner, "Loaves", "all-loaves")

	overview := parseToolJSON(t, callTool(t, k.mcpSession(owner), "describe_bdb", map[string]any{"bdb_id": bdbID}))
	described, _ := overview["formulas"].([]any)
	if len(described) != 1 {
		t.Fatalf("describe_bdb's formulas = %v, want one", overview["formulas"])
	}
	want := "https://bakery.test/bdbs/" + bdbID + "?view=" + formulas[0]
	if view, _ := described[0].(map[string]any); view["url"] != want {
		t.Errorf("the view's url = %v, want %s", view["url"], want)
	}
}
