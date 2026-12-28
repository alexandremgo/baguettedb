// Package weblink builds links to pages of the web app, for answers that give a person something to open.
package weblink

import (
	"net/url"

	"github.com/alexandremgo/baguettedb/pkg/common/apptypes"
)

// Query parameters that open a linked view on something in particular.
const (
	// RowParam opens the details of one row, by the row's rowid.
	RowParam = "row"

	// FilterPrefix starts the name of a parameter that sets one of the view's filters, before the filter's own name.
	FilterPrefix = "p."

	// DayParam shows the range holding a day, written YYYY-MM-DD, in a calendar.
	DayParam = "day"
)

// View returns the link to the formula f of the bdb bdbID in the web app at appURL. It is empty when there is nothing
// to open: no web app (an empty appURL), an action, or a view attached to another one, which only opens from its rows.
//
// The app leaves a hidden view out unless the address has hidden=1, so the link to one carries it.
func View(appURL, bdbID string, f apptypes.Formula) string {
	if appURL == "" || f.Kind != "view" || f.AttachedToFormulaID != "" {
		return ""
	}
	page, err := url.Parse(appURL)
	if err != nil {
		return ""
	}
	page = page.JoinPath("bdbs", bdbID)
	query := page.Query()
	query.Set("view", f.ID)
	if f.Hidden {
		query.Set("hidden", "1")
	}
	page.RawQuery = query.Encode()
	return page.String()
}
