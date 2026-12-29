package main

import (
	"context"
	"strings"
	"testing"

	"github.com/alexandremgo/baguettedb/pkg/starters/adapters/embedded"
	"github.com/alexandremgo/baguettedb/pkg/starters/domain"
)

// TestRenderStartersDoc_ListsEveryStarter checks that the page has each embedded starter, in catalog order, with its
// description and the prompt that creates it.
func TestRenderStartersDoc_ListsEveryStarter(t *testing.T) {
	doc, err := renderStartersDoc()
	if err != nil {
		t.Fatalf("renderStartersDoc: %v", err)
	}
	source, err := embedded.NewSource()
	if err != nil {
		t.Fatalf("NewSource: %v", err)
	}
	manifests, err := source.List(context.Background())
	if err != nil {
		t.Fatalf("List: %v", err)
	}

	rest := doc
	for _, m := range manifests {
		_, after, found := strings.Cut(rest, "\n## "+m.Icon+" "+m.Name+"\n")
		if !found {
			t.Fatalf("starter %s is missing, or out of order", m.Key)
		}
		rest = after
		entry, _, _ := strings.Cut(after, "\n## ")
		for _, want := range []string{m.Description, "With bdb, create a bdb from the " + m.Key + " starter."} {
			if !strings.Contains(entry, want) {
				t.Errorf("starter %s: missing %q in:\n%s", m.Key, want, entry)
			}
		}
	}
	if got := strings.Count(doc, "\n## "); got != len(manifests) {
		t.Errorf("page has %d entries, want %d", got, len(manifests))
	}
}

// TestRenderStarter checks what an entry shows: the views the app lists, by label or else by name, without actions nor
// hidden formulas.
func TestRenderStarter(t *testing.T) {
	var sb strings.Builder
	err := renderStarter(&sb, domain.StarterManifest{
		Key: "baking-plan", Name: "Baking plan", Icon: "🥖", Description: "What goes in the oven, day by day.",
		Formulas: []domain.StarterFormula{
			{Name: "week", Label: "Week", SQL: "SELECT * FROM bakes"},
			{Name: "today", SQL: "-- The day's batches.\nWITH d AS (SELECT 1) SELECT * FROM bakes, d"},
			{Name: "copy-week", Label: "Copy last week", SQL: "INSERT INTO bakes SELECT * FROM bakes"},
			{Name: "add-batch", Label: "Add a batch", SQL: "INSERT INTO bakes VALUES (1)", AttachedTo: "week"},
			{Name: "totals", Label: "Totals", SQL: "SELECT 1", Hidden: true},
		},
	})
	if err != nil {
		t.Fatalf("renderStarter: %v", err)
	}
	want := "\n## 🥖 Baking plan\n\nWhat goes in the oven, day by day.\n\n" +
		"**Views:** Week, today\n\n" +
		"```text wrap title=\"Ask your agent\"\nWith bdb, create a bdb from the baking-plan starter.\n```\n"
	if got := sb.String(); got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

// TestIsAction checks that a formula's SQL is read as a view or an action, and refused when it could be either.
func TestIsAction(t *testing.T) {
	tests := []struct {
		name, sql string
		want      bool
		wantErr   bool
	}{
		{name: "select", sql: "SELECT 1"},
		{name: "comment first", sql: "/* DELETE FROM bakes */ -- UPDATE bakes SET x\nselect 1"},
		{name: "with then select", sql: "WITH d AS (SELECT 1) SELECT * FROM d"},
		{name: "update", sql: "update bakes SET baked = 1", want: true},
		{name: "insert", sql: "INSERT OR IGNORE INTO bakes VALUES (1)", want: true},
		{name: "with then write", sql: "WITH d AS (SELECT 1) DELETE FROM bakes", wantErr: true},
		{name: "neither", sql: "PRAGMA table_info(bakes)", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := isAction(tt.sql)
			if (err != nil) != tt.wantErr {
				t.Fatalf("err = %v, want an error: %v", err, tt.wantErr)
			}
			if got != tt.want {
				t.Errorf("got %v, want %v", got, tt.want)
			}
		})
	}
}
