//go:build integration

package integrationtest

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"

	dbdomain "github.com/alexandremgo/baguettedb/pkg/databases/domain"
	dbservice "github.com/alexandremgo/baguettedb/pkg/databases/service"
	"github.com/alexandremgo/baguettedb/pkg/starters/adapters/embedded"
)

// applyAIMemory applies the embedded ai-memory starter for a fresh user and returns the wired services
// with the new bdb's coordinates, ready for formula runs.
func applyAIMemory(t *testing.T) (deps engineDeps, userID, bdbID uuid.UUID) {
	t.Helper()
	source, err := embedded.NewSource()
	if err != nil {
		t.Fatalf("NewSource() error = %v", err)
	}
	svc, deps := setupEngine(t, source)
	userID = uuid.New()
	bdbID, err = svc.CreateFromStarter(t.Context(), userID, testRoles, "ai-memory", "", "")
	if err != nil {
		t.Fatalf("CreateFromStarter(ai-memory) error = %v", err)
	}
	return deps, userID, bdbID
}

// TestAIMemoryRememberUpsertKeepsOmittedFields drives the remember upsert round trip: the insert lands
// with type, tags, scope and source, and a later upsert of the same slug that omits every optional field
// rewrites summary/content while keeping the stored type, tags, scope and source untouched.
func TestAIMemoryRememberUpsertKeepsOmittedFields(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "prefers-dark-mode", "summary": "prefers dark mode everywhere",
		"content": "Dark mode in every tool that offers it.",
		"type":    "preference", "tags": `["ui"]`, "scope": "claude-code", "source": "claude-code",
	})
	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "prefers-dark-mode", "summary": "prefers dark mode, light only for print",
		"content": "Dark mode everywhere; light theme only when printing.",
	})

	row := execSQL(t, deps, userID, bdbID,
		"SELECT summary, type, tags, scope, source FROM memories WHERE slug = 'prefers-dark-mode'",
		dbdomain.IntentQuery)
	if v := cell(t, row, 0, "summary"); v != "prefers dark mode, light only for print" {
		t.Errorf("summary = %v, want the rewritten one", v)
	}
	if v := cell(t, row, 0, "type"); v != "preference" {
		t.Errorf("type = %v, want kept on omission", v)
	}
	if v := cell(t, row, 0, "tags"); v != `["ui"]` {
		t.Errorf("tags = %v, want kept on omission", v)
	}
	if v := cell(t, row, 0, "scope"); v != "claude-code" {
		t.Errorf("scope = %v, want kept on omission", v)
	}
	if v := cell(t, row, 0, "source"); v != "claude-code" {
		t.Errorf("source = %v, want kept on omission", v)
	}
}

// memoriesPage returns the slugs of one page of memories-list, and the cursor of the next page: 0 after the last one.
func memoriesPage(
	t *testing.T, deps engineDeps, userID, bdbID uuid.UUID, cursor int64, limit int,
) (slugs []string, next int64) {
	t.Helper()
	res := runFormula(t, deps, userID, bdbID, "memories-list", map[string]any{
		"cursor": float64(cursor), "limit": float64(limit),
	})
	for row := range res.Result.Rows {
		slugs = append(slugs, cell(t, res.Result, row, "slug").(string))
	}
	if res.Pagination.HasMore {
		next = *res.Pagination.NextCursor
	}
	return slugs, next
}

// TestAIMemoryListShowsLastUpdatedFirst checks that memories-list starts with the memory updated last.
//
// It reads the list two memories at a time. Two of the memories have the same update time and fall on different pages:
// no memory may be missing or come back twice. Then it edits the oldest memory, which must move to the top.
func TestAIMemoryListShowsLastUpdatedFirst(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	for slug, updatedAt := range map[string]string{
		"rye-supplier":   "2026-12-01 08:00:00",
		"oven-two":       "2026-12-05 08:00:00",
		"saturday-stall": "2026-12-05 08:00:00",
		"butter-brand":   "2026-12-09 08:00:00",
		"shop-hours":     "2026-12-03 08:00:00",
	} {
		runFormula(t, deps, userID, bdbID, "remember", map[string]any{
			"slug": slug, "summary": "about " + slug, "content": "What to know about " + slug + ".",
		})
		execSQL(t, deps, userID, bdbID,
			"UPDATE memories SET updated_at = '"+updatedAt+"' WHERE slug = '"+slug+"'", dbdomain.IntentExecute)
	}

	var pages [][]string
	var all []string
	for cursor := int64(0); len(pages) == 0 || cursor != 0; {
		var page []string
		page, cursor = memoriesPage(t, deps, userID, bdbID, cursor, 2)
		pages = append(pages, page)
		all = append(all, page...)
		if len(pages) > 3 {
			t.Fatalf("memories-list never ends: %v", pages)
		}
	}
	// The two memories with the same update time come in either order.
	slices.Sort(all[1:3])
	want := []string{"butter-brand", "oven-two", "saturday-stall", "shop-hours", "rye-supplier"}
	if !slices.Equal(all, want) {
		t.Errorf("memories-list = %v, want %v", pages, want)
	}

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "rye-supplier", "summary": "the rye comes on Tuesdays", "content": "The rye flour comes on Tuesdays.",
	})
	if first, _ := memoriesPage(t, deps, userID, bdbID, 0, 1); !slices.Equal(first, []string{"rye-supplier"}) {
		t.Errorf("first memory after the edit = %v, want rye-supplier", first)
	}
}

// TestAIMemoryTypeVocabularyEnforced pins the enforced type enum: a remember run with a type outside
// the vocabulary is rejected naming the param, nothing is written, and the same guard holds on
// edit-memory and by-type.
func TestAIMemoryTypeVocabularyEnforced(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	_, err := deps.formulaSvc.RunFormula(t.Context(), userID, bdbID, "remember",
		dbservice.FormulaRunInput{Params: map[string]any{
			"slug": "typo-type", "summary": "s", "content": "c", "type": "prefernce",
		}})
	if err == nil || !strings.Contains(err.Error(), "type") {
		t.Fatalf("remember with a typo type: err = %v, want a rejection naming the param", err)
	}
	count := execSQL(t, deps, userID, bdbID, "SELECT COUNT(*) AS n FROM memories", dbdomain.IntentQuery)
	if v := cell(t, count, 0, "n"); v != int64(0) {
		t.Errorf("memories after the rejected run = %v, want none written", v)
	}

	runFormula(t, deps, userID, bdbID, "remember",
		map[string]any{"slug": "a-fact", "summary": "s", "content": "c", "type": "fact"})
	rowid := cell(t, execSQL(t, deps, userID, bdbID,
		"SELECT id FROM memories WHERE slug = 'a-fact'", dbdomain.IntentQuery), 0, "id")
	_, err = deps.formulaSvc.RunFormula(t.Context(), userID, bdbID, "edit-memory",
		dbservice.FormulaRunInput{Params: map[string]any{
			"rowid": float64(rowid.(int64)), "slug": "a-fact", "summary": "s", "content": "c", "type": "facts",
		}})
	if err == nil || !strings.Contains(err.Error(), "type") {
		t.Errorf("edit-memory with an off-vocabulary type: err = %v, want a rejection naming the param", err)
	}
	if _, err = deps.formulaSvc.RunFormula(t.Context(), userID, bdbID, "by-type",
		dbservice.FormulaRunInput{Params: map[string]any{"type": "unknown"}}); err == nil {
		t.Errorf("by-type with an off-vocabulary type: err = nil, want a rejection")
	}
	if hits := runFormula(t, deps, userID, bdbID, "by-type",
		map[string]any{"type": "fact"}); len(hits.Result.Rows) != 1 {
		t.Errorf("by-type(fact) rows = %d, want the one fact", len(hits.Result.Rows))
	}
}

// TestAIMemoryEditDefaultsAndCaps pins the declared defaults: an edit omitting tags and scope resets
// them to '[]' / 'global' (the edit rewrites the memory whole, unlike remember's keep-on-omit), and
// boot / recall bind their default cap while an explicit max_rows narrows them.
func TestAIMemoryEditDefaultsAndCaps(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "workspace-layout", "summary": "keeps terminals on the left monitor",
		"content": "Terminals left, browser right.", "tags": `["workspace"]`, "scope": "claude-code",
	})
	rowid := cell(t, execSQL(t, deps, userID, bdbID,
		"SELECT id FROM memories WHERE slug = 'workspace-layout'", dbdomain.IntentQuery), 0, "id")
	runFormula(t, deps, userID, bdbID, "edit-memory", map[string]any{
		"rowid": float64(rowid.(int64)), "slug": "workspace-layout",
		"summary": "keeps terminals on the left monitor", "content": "Terminals left, browser right.",
	})
	row := execSQL(t, deps, userID, bdbID,
		"SELECT tags, scope FROM memories WHERE slug = 'workspace-layout'", dbdomain.IntentQuery)
	if v := cell(t, row, 0, "tags"); v != `[]` {
		t.Errorf("tags after a tag-less edit = %v, want the default empty array", v)
	}
	if v := cell(t, row, 0, "scope"); v != "global" {
		t.Errorf("scope after a scope-less edit = %v, want the default global", v)
	}

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "second-memory", "summary": "a second searchable memory", "content": "Also mentions terminals.",
	})
	if all := runFormula(t, deps, userID, bdbID, "boot", nil); len(all.Result.Rows) != 2 {
		t.Errorf("boot rows = %d, want both under the default cap", len(all.Result.Rows))
	}
	if capped := runFormula(t, deps, userID, bdbID, "boot",
		map[string]any{"max_rows": 1.0}); len(capped.Result.Rows) != 1 {
		t.Errorf("boot(max_rows=1) rows = %d, want 1", len(capped.Result.Rows))
	}
	if hits := runFormula(t, deps, userID, bdbID, "recall",
		map[string]any{"query": "terminals"}); len(hits.Result.Rows) != 2 {
		t.Errorf("recall rows = %d, want both matches under the default cap", len(hits.Result.Rows))
	}
	if capped := runFormula(t, deps, userID, bdbID, "recall",
		map[string]any{"query": "terminals", "max_rows": 1.0}); len(capped.Result.Rows) != 1 {
		t.Errorf("recall(max_rows=1) rows = %d, want 1", len(capped.Result.Rows))
	}
}

// TestAIMemoryAmendMemoryPatchesContent checks that amend-memory replaces the one passage of a memory's content,
// leaves its summary alone and restarts its staleness clock, as any rewrite of the content does.
func TestAIMemoryAmendMemoryPatchesContent(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "bakery-oven-schedule", "summary": "the bakery's oven schedule",
		"content": "The first batch goes in at 5:00.\nThe sourdough proofs overnight.",
	})
	idCell := cell(t, execSQL(t, deps, userID, bdbID, "SELECT id FROM memories", dbdomain.IntentQuery), 0, "id")
	memoryID := float64(idCell.(int64))
	runFormula(t, deps, userID, bdbID, "reaffirm", map[string]any{"rowid": memoryID})

	runFormula(t, deps, userID, bdbID, "amend-memory", map[string]any{
		"memory_id": memoryID, "old": "at 5:00", "new": "at 4:30",
	})

	row := execSQL(t, deps, userID, bdbID,
		"SELECT summary, content, verified_at FROM memories WHERE slug = 'bakery-oven-schedule'", dbdomain.IntentQuery)
	if v := cell(t, row, 0, "content"); v != "The first batch goes in at 4:30.\nThe sourdough proofs overnight." {
		t.Errorf("content = %q, want the one passage replaced", v)
	}
	if v := cell(t, row, 0, "summary"); v != "the bakery's oven schedule" {
		t.Errorf("summary = %v, want it untouched", v)
	}
	if v := cell(t, row, 0, "verified_at"); v != nil {
		t.Errorf("verified_at = %v, want it cleared so the staleness clock restarts", v)
	}

	_, err := deps.formulaSvc.RunFormula(t.Context(), userID, bdbID, "amend-memory", dbservice.FormulaRunInput{
		Params: map[string]any{"memory_id": memoryID, "old": "croissants", "new": "x"},
	})
	if err == nil || !strings.Contains(err.Error(), "text_patch: old not found") {
		t.Errorf("amending an absent passage: error = %v, want it refused", err)
	}
}

// TestAIMemoryRecallTakesPunctuation checks that recall finds a memory by words carrying punctuation, a hyphenated
// name and a time of day, which raw FTS5 would read as syntax and fail on, and that every word has to be found.
func TestAIMemoryRecallTakesPunctuation(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "bakery-oven-schedule", "summary": "the bakery's deck-oven schedule",
		"content": "The deck-oven (no.2) takes the first batch at 5:00.",
	})
	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "bakery-shop-window", "summary": "the bakery's shop window",
		"content": "Repainted in spring; the deck chairs stay outside.",
	})

	for _, tc := range []struct {
		query string
		want  []string
	}{
		{"deck-oven", []string{"bakery-oven-schedule"}},
		{"5:00", []string{"bakery-oven-schedule"}},
		{"deck spring", []string{"bakery-shop-window"}},
		{"deck croissant", nil},
	} {
		found := runFormula(t, deps, userID, bdbID, "recall", map[string]any{"query": tc.query})
		var got []string
		for row := range found.Result.Rows {
			slug, _ := cell(t, found.Result, row, "slug").(string)
			got = append(got, slug)
		}
		if !slices.Equal(got, tc.want) {
			t.Errorf("recall %q found %q, want %q", tc.query, got, tc.want)
		}
	}
}

// logEvent adds an entry to the ai-memory log through the log formula and returns its id.
func logEvent(t *testing.T, deps engineDeps, userID, bdbID uuid.UUID, kind, content string) int64 {
	t.Helper()
	res := runFormula(t, deps, userID, bdbID, "log", map[string]any{
		"kind": kind, "content": content, "source": "claude-code", "session": "bakery-morning",
	})
	if res.Result.LastInsertRowID == nil {
		t.Fatalf("log(%q) returned no inserted id", content)
	}
	return *res.Result.LastInsertRowID
}

// memoryHistory returns the content of the log entries behind a memory, oldest first, through memory-history.
func memoryHistory(t *testing.T, deps engineDeps, userID, bdbID uuid.UUID, slug string) []string {
	t.Helper()
	id := cell(t, execSQL(t, deps, userID, bdbID,
		"SELECT id FROM memories WHERE slug = '"+slug+"'", dbdomain.IntentQuery), 0, "id")
	res := runFormula(t, deps, userID, bdbID, "memory-history", map[string]any{"memory_id": float64(id.(int64))})
	var contents []string
	for row := range res.Result.Rows {
		content, _ := cell(t, res.Result, row, "content").(string)
		contents = append(contents, content)
	}
	return contents
}

// TestAIMemoryRewriteKeepsOldVersionInLog checks that rewriting a memory's summary or content copies its previous
// version into the log as a memory-change entry linked to the memory, while a change that leaves both alone (a pin)
// adds nothing.
func TestAIMemoryRewriteKeepsOldVersionInLog(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "first-batch-time", "summary": "the first batch goes in at 5:00",
		"content": "The bakery's first batch goes in the oven at 5:00.", "source": "claude-code",
	})
	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "first-batch-time", "summary": "the first batch goes in at 4:30",
		"content": "The bakery's first batch goes in the oven at 4:30.", "source": "codex",
	})
	id := cell(t, execSQL(t, deps, userID, bdbID,
		"SELECT id FROM memories WHERE slug = 'first-batch-time'", dbdomain.IntentQuery), 0, "id")
	runFormula(t, deps, userID, bdbID, "toggle-pin", map[string]any{"rowid": float64(id.(int64))})

	events := execSQL(t, deps, userID, bdbID,
		"SELECT kind, source, content FROM events", dbdomain.IntentQuery)
	if len(events.Rows) != 1 {
		t.Fatalf("events = %d, want one copy of the rewritten version and none for the pin", len(events.Rows))
	}
	if v := cell(t, events, 0, "kind"); v != "memory-change" {
		t.Errorf("kind = %v, want memory-change", v)
	}
	if v := cell(t, events, 0, "source"); v != "codex" {
		t.Errorf("source = %v, want the writer of the change", v)
	}
	content, _ := cell(t, events, 0, "content").(string)
	if !strings.Contains(content, "`first-batch-time` before this change") ||
		!strings.Contains(content, "goes in the oven at 5:00.") {
		t.Errorf("content = %q, want the slug and the previous version", content)
	}

	if got := memoryHistory(t, deps, userID, bdbID, "first-batch-time"); !slices.Equal(got, []string{content}) {
		t.Errorf("memory-history = %q, want the copied version linked to the memory", got)
	}
}

// TestAIMemoryForgetKeepsLastVersionInLog checks that forgetting a memory leaves its last version in the log.
func TestAIMemoryForgetKeepsLastVersionInLog(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "rye-supplier", "summary": "rye flour comes from the mill on the river",
		"content": "Rye flour is ordered from the mill on the river, every Monday.",
	})
	id := cell(t, execSQL(t, deps, userID, bdbID,
		"SELECT id FROM memories WHERE slug = 'rye-supplier'", dbdomain.IntentQuery), 0, "id")
	runFormula(t, deps, userID, bdbID, "forget", map[string]any{"rowid": float64(id.(int64))})

	events := execSQL(t, deps, userID, bdbID, "SELECT kind, content FROM events", dbdomain.IntentQuery)
	if len(events.Rows) != 1 {
		t.Fatalf("events = %d, want the forgotten memory's last version", len(events.Rows))
	}
	content, _ := cell(t, events, 0, "content").(string)
	if !strings.Contains(content, "`rye-supplier` forgotten") || !strings.Contains(content, "every Monday") {
		t.Errorf("content = %q, want the slug and the last version", content)
	}
}

// TestAIMemoryLogNeverEdited checks that a log entry cannot be edited and an empty one is refused, while deleting
// one goes through and takes it out of search-log too.
func TestAIMemoryLogNeverEdited(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	eventID := logEvent(t, deps, userID, bdbID, "said", "I'd rather keep the croissants for weekends.")

	_, err := deps.querySvc.Execute(t.Context(), userID, bdbID,
		"UPDATE events SET content = 'croissants every day' WHERE id = "+strconv.FormatInt(eventID, 10),
		nil, dbdomain.IntentExecute)
	if err == nil || !strings.Contains(err.Error(), "events are never modified") {
		t.Errorf("editing a log entry: err = %v, want it refused", err)
	}

	_, err = deps.formulaSvc.RunFormula(t.Context(), userID, bdbID, "log", dbservice.FormulaRunInput{
		Params: map[string]any{"kind": "said", "content": "  "},
	})
	if err == nil {
		t.Errorf("logging an empty entry: err = nil, want it refused")
	}

	runFormula(t, deps, userID, bdbID, "delete-event", map[string]any{"rowid": float64(eventID)})
	found := runFormula(t, deps, userID, bdbID, "search-log", map[string]any{"query": "croissants"})
	if len(found.Result.Rows) != 0 {
		t.Errorf("search-log after the delete = %d rows, want none", len(found.Result.Rows))
	}
}

// TestAIMemoryRememberLinksEventIDs checks that remember links the log entries passed as event_ids and returns the
// memory's id as memory_id, on creation and on update, that memory-history returns the entries oldest first along
// with later versions, and that an unknown id is refused.
func TestAIMemoryRememberLinksEventIDs(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	said := logEvent(t, deps, userID, bdbID, "said", "Sourdough only, no yeast in the country loaf.")
	decided := logEvent(t, deps, userID, bdbID, "decision", "The country loaf moves to a 36-hour sourdough.")
	logEvent(t, deps, userID, bdbID, "said", "The shop window gets repainted in spring.")

	created := runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "country-loaf-recipe", "summary": "the country loaf is a 36-hour sourdough",
		"content":   "The country loaf is a 36-hour sourdough, with no yeast.",
		"event_ids": "[" + strconv.FormatInt(said, 10) + ", " + strconv.FormatInt(decided, 10) + "]",
	})
	memoryID := cell(t, execSQL(t, deps, userID, bdbID,
		"SELECT id FROM memories WHERE slug = 'country-loaf-recipe'", dbdomain.IntentQuery), 0, "id")
	if got := cell(t, created.Result, 0, "memory_id"); got != memoryID {
		t.Errorf("remember returned memory_id %v, want the memory's id %v", got, memoryID)
	}
	want := []string{
		"Sourdough only, no yeast in the country loaf.",
		"The country loaf moves to a 36-hour sourdough.",
	}
	if got := memoryHistory(t, deps, userID, bdbID, "country-loaf-recipe"); !slices.Equal(got, want) {
		t.Errorf("memory-history = %q, want the two linked entries in order", got)
	}

	updated := runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "country-loaf-recipe", "summary": "the country loaf is a 48-hour sourdough",
		"content": "The country loaf is a 48-hour sourdough, with no yeast.",
	})
	if got := cell(t, updated.Result, 0, "memory_id"); got != memoryID {
		t.Errorf("remember on an existing slug returned memory_id %v, want %v", got, memoryID)
	}
	if got := memoryHistory(t, deps, userID, bdbID, "country-loaf-recipe"); len(got) != 3 ||
		!strings.Contains(got[2], "36-hour sourdough, with no yeast.") {
		t.Errorf("memory-history after a rewrite = %q, want the two sources then the previous version", got)
	}

	_, err := deps.formulaSvc.RunFormula(t.Context(), userID, bdbID, "remember", dbservice.FormulaRunInput{
		Params: map[string]any{"slug": "baguette-length", "summary": "s", "content": "c", "event_ids": "[9999]"},
	})
	if err == nil {
		t.Errorf("remember with an unknown event id: err = nil, want it refused")
	}
}

// TestAIMemorySearchLog checks that search-log finds entries by words carrying punctuation, that every word has to
// be found, and that kind narrows the results.
func TestAIMemorySearchLog(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	logEvent(t, deps, userID, bdbID, "said", "The deck-oven (no.2) is for the rye, from 5:00.")
	logEvent(t, deps, userID, bdbID, "decision", "The deck-oven gets serviced in spring.")

	for _, tc := range []struct {
		params map[string]any
		want   int
	}{
		{map[string]any{"query": "deck-oven"}, 2},
		{map[string]any{"query": "5:00 rye"}, 1},
		{map[string]any{"query": "deck-oven croissant"}, 0},
		{map[string]any{"query": "deck-oven", "kind": "decision"}, 1},
	} {
		found := runFormula(t, deps, userID, bdbID, "search-log", tc.params)
		if len(found.Result.Rows) != tc.want {
			t.Errorf("search-log %v = %d rows, want %d", tc.params, len(found.Result.Rows), tc.want)
		}
	}
}

// TestAIMemoryPinShowsOnTheCard checks that toggle-pin marks a memory's card and takes the mark away again. The slug
// stays as it is, and the pin is not an update of the memory.
func TestAIMemoryPinShowsOnTheCard(t *testing.T) {
	deps, userID, bdbID := applyAIMemory(t)

	runFormula(t, deps, userID, bdbID, "remember", map[string]any{
		"slug": "oven-two", "summary": "Oven 2 runs hot", "content": "Oven 2 runs 10 degrees hot.",
	})
	execSQL(t, deps, userID, bdbID,
		"UPDATE memories SET updated_at = '2026-12-01 08:00:00'", dbdomain.IntentExecute)

	list := runFormula(t, deps, userID, bdbID, "memories-list", nil).Result
	rowid := float64(cell(t, list, 0, "rowid").(int64))
	for _, want := range []string{"📌 oven-two", "oven-two"} {
		runFormula(t, deps, userID, bdbID, "toggle-pin", map[string]any{"rowid": rowid})
		list = runFormula(t, deps, userID, bdbID, "memories-list", nil).Result
		if title := cell(t, list, 0, "display_title"); title != want {
			t.Errorf("title = %q, want %q", title, want)
		}
		if slug := cell(t, list, 0, "slug"); slug != "oven-two" {
			t.Errorf("slug = %q, want it without the mark", slug)
		}
		if at := cell(t, list, 0, "updated_at"); at != "2026-12-01 08:00:00" {
			t.Errorf("updated_at = %v, want the pin to leave it alone", at)
		}
	}
}
