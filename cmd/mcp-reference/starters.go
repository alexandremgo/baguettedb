package main

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"github.com/alexandremgo/baguettedb/pkg/starters/adapters/embedded"
	"github.com/alexandremgo/baguettedb/pkg/starters/domain"
)

// startersIntro opens the starters page. Its first paragraph also serves as the page's summary.
const startersIntro = "# Starters\n\n" +
	"A starter is a ready-made bdb about one topic. It comes with its tables, its views and actions, and " +
	"instructions for agents.\n\n" +
	"To create one, give your agent the prompt under it, or run `bdb bdbs create --starter` with the key the prompt " +
	"names, such as `kanban`. The bdb is then yours: ask your agent to change anything in it.\n"

// renderStartersDoc renders the starters embedded in the binary, in catalog order.
func renderStartersDoc() (string, error) {
	source, err := embedded.NewSource()
	if err != nil {
		return "", fmt.Errorf("loading the starters: %w", err)
	}
	manifests, err := source.List(context.Background())
	if err != nil {
		return "", fmt.Errorf("listing the starters: %w", err)
	}

	var sb strings.Builder
	sb.WriteString(startersIntro)
	for _, m := range manifests {
		if err := renderStarter(&sb, m); err != nil {
			return "", fmt.Errorf("rendering starter %s: %w", m.Key, err)
		}
	}
	return sb.String(), nil
}

// renderStarter writes one starter: what it is for, the views a member finds in it, and the prompt that creates it.
// Actions are left out: most are attached to a view, so listing the few that aren't would suggest there are no others.
func renderStarter(sb *strings.Builder, m domain.StarterManifest) error {
	var views []string
	for _, f := range m.Formulas {
		if f.Hidden || f.AttachedTo != "" {
			continue
		}
		title := f.Label
		if title == "" {
			title = f.Name
		}
		writes, err := isAction(f.SQL)
		if err != nil {
			return fmt.Errorf("formula %s: %w", f.Name, err)
		}
		if !writes {
			views = append(views, title)
		}
	}

	fmt.Fprintf(sb, "\n## %s\n\n%s\n\n", strings.TrimSpace(m.Icon+" "+m.Name), m.Description)
	if len(views) > 0 {
		fmt.Fprintf(sb, "**Views:** %s\n\n", strings.Join(views, ", "))
	}
	fmt.Fprintf(sb, "```text wrap title=\"Ask your agent\"\nWith bdb, create a bdb from the %s starter.\n```\n", m.Key)
	return nil
}

var (
	sqlComment = regexp.MustCompile(`(?s)--[^\n]*|/\*.*?\*/`)
	sqlWrite   = regexp.MustCompile(
		`(?i)\b(INSERT\s+(OR\s+\w+\s+)?INTO|REPLACE\s+INTO|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b`,
	)
)

// isAction tells whether a formula's SQL writes, from its first keyword. It returns an error when that keyword doesn't
// settle it, as with a WITH that leads to a write.
func isAction(sql string) (bool, error) {
	sql = strings.TrimSpace(sqlComment.ReplaceAllString(sql, " "))
	keyword, _, _ := strings.Cut(strings.ToUpper(strings.Join(strings.Fields(sql), " ")), " ")
	switch keyword {
	case "INSERT", "UPDATE", "DELETE", "REPLACE":
		return true, nil
	case "SELECT", "WITH":
		if !sqlWrite.MatchString(sql) {
			return false, nil
		}
	}
	return false, fmt.Errorf("can't tell a view from an action in SQL opening with %q", keyword)
}
