//go:build integration

package integrationtest

import (
	"encoding/json"
	"strings"
	"testing"
)

// linkedFormula is a formula of a description, with the fields that tell whether it has a page of its own.
type linkedFormula struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Kind       string `json:"kind"`
	URL        string `json:"url"`
	AttachedTo string `json:"attached_to_formula_id"`
}

// TestRun_ViewLinks checks that views have links only while bdb serve runs on the data directory, in bdbs describe,
// with and without --json, and in describe_bdb over a bdb mcp started before the server: they lead to the web app's
// address, and an action or an attached view has none.
func TestRun_ViewLinks(t *testing.T) {
	dataDir := newKanban(t)
	const app = "http://bakery.test"
	t.Setenv("BAGUETTEDB_APP_BASE_URL", app)

	type description struct {
		ID       string          `json:"id"`
		Formulas []linkedFormula `json:"formulas"`
		URLHelp  string          `json:"url_help"`
	}
	describe := func() (text string, d description) {
		t.Helper()
		code, text, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "bdbs", "describe", "Kanban")
		if code != exitOK {
			t.Fatalf("bdbs describe = %d, stderr %q", code, stderr)
		}
		code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "bdbs", "describe", "Kanban", "--json")
		if err := json.Unmarshal([]byte(stdout), &d); code != exitOK || err != nil {
			t.Fatalf("bdbs describe --json = %d (%v), stderr %q", code, err, stderr)
		}
		return text, d
	}
	_, d := describe()
	c, _, stopMCP := startMCP(t, dataDir)
	defer stopMCP()

	// check fails the test unless every way of describing the bdb gives its views' links when served, and none
	// otherwise.
	check := func(step string, served bool) {
		t.Helper()
		text, d := describe()
		if got := strings.Contains(text, "\nLINKS\n"); got != served {
			t.Errorf("%s: bdbs describe has a LINKS section = %t, want %t", step, got, served)
		}
		overMCP := callToolJSON[description](t, c, "describe_bdb", map[string]any{"bdb_id": d.ID})
		for source, help := range map[string]string{"--json": d.URLHelp, "MCP": overMCP.URLHelp} {
			if (help != "") != served || !strings.Contains(text, help) {
				t.Errorf("%s: the help on links in %s = %q, want it only when served, as the text has it", step, source,
					help)
			}
		}
		attachedTo := map[string]string{}
		for _, f := range d.Formulas {
			attachedTo[f.ID] = f.AttachedTo
		}
		for source, formulas := range map[string][]linkedFormula{"--json": d.Formulas, "MCP": overMCP.Formulas} {
			for _, f := range formulas {
				want := ""
				if served && f.Kind == "view" && attachedTo[f.ID] == "" {
					want = app + "/bdbs/" + d.ID + "?view=" + f.ID
				}
				if f.URL != want {
					t.Errorf("%s: the link of %s in %s = %q, want %q", step, f.Name, source, f.URL, want)
				}
				if want != "" && !strings.Contains(text, want) {
					t.Errorf("%s: bdbs describe doesn't print %s", step, want)
				}
			}
		}
	}
	if len(d.Formulas) == 0 {
		t.Fatal("the bdb has no formulas to link")
	}
	check("before serve", false)
	_, _, stopServe := startServe(t, dataDir)
	check("while serving", true)
	stopServe()
	check("after serve", false)
}
