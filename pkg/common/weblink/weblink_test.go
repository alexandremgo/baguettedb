package weblink

import (
	"net/url"
	"testing"

	"github.com/alexandremgo/baguettedb/pkg/common/apptypes"
)

// TestView checks the link to a view, whatever the form of the app's address, and that a formula with no page of its
// own, or no web app, gives no link.
func TestView(t *testing.T) {
	board := apptypes.Formula{ID: "f1", Kind: "view"}
	tests := []struct {
		name, appURL string
		formula      apptypes.Formula
		want         string
	}{
		{"a view", "https://bakery.test", board, "https://bakery.test/bdbs/b1?view=f1"},
		{"an address with a final slash", "https://bakery.test/", board, "https://bakery.test/bdbs/b1?view=f1"},
		{"an app under a path", "https://bakery.test/app", board, "https://bakery.test/app/bdbs/b1?view=f1"},
		{"no web app", "", board, ""},
		{"an unreadable address", "http://bakery.test:oven", board, ""},
		{"an action", "https://bakery.test", apptypes.Formula{ID: "f1", Kind: "action"}, ""},
		{
			"an attached view", "https://bakery.test",
			apptypes.Formula{ID: "f1", Kind: "view", AttachedToFormulaID: "f0"}, "",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := View(tt.appURL, "b1", tt.formula); got != tt.want {
				t.Errorf("View = %q, want %q", got, tt.want)
			}
		})
	}
}

// TestView_Hidden checks that the link to a hidden view asks the app to show hidden views, and still names the view.
func TestView_Hidden(t *testing.T) {
	link := View("https://bakery.test", "b1", apptypes.Formula{ID: "f1", Kind: "view", Hidden: true})
	page, err := url.Parse(link)
	if err != nil {
		t.Fatalf("View = %q, not a URL: %v", link, err)
	}
	if got := page.Query(); got.Get("view") != "f1" || got.Get("hidden") != "1" {
		t.Errorf("View = %q, want view=f1 and hidden=1", link)
	}
}
