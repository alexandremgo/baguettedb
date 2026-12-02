package domain

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

// TestReduceChangeValues_UpdateKeepsChangedColumns checks the columns kept for an update:
//   - only the columns whose value changed are kept;
//   - a column that is only in the old values, or only in the new ones, counts as changed;
//   - the maps passed in are not modified.
func TestReduceChangeValues_UpdateKeepsChangedColumns(t *testing.T) {
	oldValues := map[string]any{"id": json.Number("3"), "title": "Rye", "grams": json.Number("800"), "legacy": "x"}
	newValues := map[string]any{"id": json.Number("3"), "title": "Rye loaf", "grams": json.Number("800")}

	reduced := ReduceChangeValues(ChangeOpUpdate, oldValues, newValues, 500)

	wantOld := map[string]any{"title": "Rye", "legacy": "x"}
	wantNew := map[string]any{"title": "Rye loaf"}
	if !reflect.DeepEqual(reduced.Old, wantOld) || !reflect.DeepEqual(reduced.New, wantNew) {
		t.Errorf("reduced = %v / %v, want %v / %v", reduced.Old, reduced.New, wantOld, wantNew)
	}
	if reduced.Diffs != nil {
		t.Errorf("diffs = %v, want none for short values", reduced.Diffs)
	}
	if len(oldValues) != 4 || len(newValues) != 3 {
		t.Errorf("logged values were modified: %v / %v", oldValues, newValues)
	}
}

// TestReduceChangeValues_JSONRecordedTwoWaysIsUnchanged checks a value stored from a JSON function. The change log
// can record it as a list on one side and as the text of that list on the other: it must not count as changed.
func TestReduceChangeValues_JSONRecordedTwoWaysIsUnchanged(t *testing.T) {
	oldValues := map[string]any{"tags": []any{"dark", "seeded"}, "title": "Rye"}
	newValues := map[string]any{"tags": `["dark", "seeded"]`, "title": "Rye loaf"}

	reduced := ReduceChangeValues(ChangeOpUpdate, oldValues, newValues, 500)

	if _, shown := reduced.New["tags"]; shown || len(reduced.Old) != 1 || len(reduced.New) != 1 {
		t.Errorf("reduced = %v / %v, want the title alone", reduced.Old, reduced.New)
	}

	// A list that did change is shown.
	newValues["tags"] = `["dark"]`
	if reduced = ReduceChangeValues(ChangeOpUpdate, oldValues, newValues, 500); reduced.New["tags"] != `["dark"]` {
		t.Errorf("new tags = %v, want the changed list", reduced.New["tags"])
	}
}

// TestReduceChangeValues_UnchangedUpdateShowsNothing checks that an update that changed no value has no old value
// and no new value left.
func TestReduceChangeValues_UnchangedUpdateShowsNothing(t *testing.T) {
	values := map[string]any{"id": json.Number("1"), "title": "Rye"}

	reduced := ReduceChangeValues(ChangeOpUpdate, values, values, 500)

	if reduced.Old != nil || reduced.New != nil || reduced.Diffs != nil {
		t.Errorf("reduced = %+v, want nothing", reduced)
	}
}

// TestReduceChangeValues_DiffsATextOfSeveralLines checks that a text of several lines changed by an update gets a
// diff:
//   - the old and the new text are each replaced by a TextCut with only its length;
//   - the diff has the changed lines, three unchanged lines around them, and the number of lines of both texts.
func TestReduceChangeValues_DiffsATextOfSeveralLines(t *testing.T) {
	recipe := steps(100)
	edited := append([]string{}, recipe...)
	edited[49] = "rest the dough"
	oldValues := map[string]any{"body": strings.Join(recipe, "\n"), "title": "Rye"}
	newValues := map[string]any{"body": strings.Join(edited, "\n"), "title": "Rye"}

	reduced := ReduceChangeValues(ChangeOpUpdate, oldValues, newValues, 500)

	if reduced.Old["body"] != (TextCut{Length: 791}) || reduced.New["body"] != (TextCut{Length: 798}) {
		t.Errorf("bodies = %#v / %#v, want cut texts with only their lengths, 791 and 798", reduced.Old["body"],
			reduced.New["body"])
	}
	diff, ok := reduced.Diffs["body"]
	if !ok || len(diff.Hunks) != 1 {
		t.Fatalf("diffs = %+v, want one hunk for the body", reduced.Diffs)
	}
	if diff.OldLines != 100 || diff.NewLines != 100 || diff.Hunks[0].OldStart != 47 || diff.Hunks[0].NewStart != 47 {
		t.Errorf("diff = %d and %d lines, hunk at %d/%d; want 100 and 100, at 47/47",
			diff.OldLines, diff.NewLines, diff.Hunks[0].OldStart, diff.Hunks[0].NewStart)
	}
	want := []string{
		" step 47", " step 48", " step 49", "-step 50", "+rest the dough", " step 51", " step 52", " step 53",
	}
	if got := patch(diff.Hunks[0].Lines); !reflect.DeepEqual(got, want) {
		t.Errorf("hunk = %q, want %q", got, want)
	}
}

// TestReduceChangeValues_DiffsAShortTextOfSeveralLines checks that the diff does not depend on the length of the
// text: a short text of several lines gets one too.
func TestReduceChangeValues_DiffsAShortTextOfSeveralLines(t *testing.T) {
	reduced := ReduceChangeValues(ChangeOpUpdate, map[string]any{"body": "mix\nbake"},
		map[string]any{"body": "mix\nrest\nbake"}, 500)

	diff, ok := reduced.Diffs["body"]
	if !ok || len(diff.Hunks) != 1 || diff.OldLines != 2 || diff.NewLines != 3 {
		t.Fatalf("diffs = %+v, want one hunk between a text of 2 lines and a text of 3", reduced.Diffs)
	}
	want := []string{" mix", "+rest", " bake"}
	if got := patch(diff.Hunks[0].Lines); !reflect.DeepEqual(got, want) {
		t.Errorf("hunk = %q, want %q", got, want)
	}
	if reduced.Old["body"] != (TextCut{Length: 8}) || reduced.New["body"] != (TextCut{Length: 13}) {
		t.Errorf("bodies = %#v / %#v, want cut texts with only their lengths, 8 and 13", reduced.Old["body"],
			reduced.New["body"])
	}
}

// TestReduceChangeValues_OneLineTextHasNoDiff checks that a text of one line is sent as it is when it is short: its
// diff would only repeat the two values.
func TestReduceChangeValues_OneLineTextHasNoDiff(t *testing.T) {
	reduced := ReduceChangeValues(ChangeOpUpdate, map[string]any{"title": "Rye"}, map[string]any{"title": "Rye loaf"},
		500)

	if reduced.Diffs != nil || reduced.Old["title"] != "Rye" || reduced.New["title"] != "Rye loaf" {
		t.Errorf("reduced = %+v, want the two titles whole and no diff", reduced)
	}
}

// TestReduceChangeValues_NoDiffWhenItWouldWeighMore checks the two cases where a long text has no diff and is cut
// to an excerpt instead: a text of one long line, and a text of several lines rewritten from start to end.
func TestReduceChangeValues_NoDiffWhenItWouldWeighMore(t *testing.T) {
	recipe := strings.Join(steps(300), "\n")
	tests := []struct {
		name          string
		before, after string
	}{
		{"one long line", strings.Repeat("knead ", 200), strings.Repeat("knead ", 199) + "rest"},
		{"rewritten throughout", recipe, strings.ReplaceAll(recipe, "step", "stage")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reduced := ReduceChangeValues(ChangeOpUpdate, map[string]any{"body": tt.before},
				map[string]any{"body": tt.after}, 500)
			if len(reduced.Diffs) != 0 {
				t.Errorf("diffs = %+v, want none", reduced.Diffs)
			}
			if cut, ok := reduced.New["body"].(TextCut); !ok || cut.Excerpt == "" {
				t.Errorf("new body = %#v, want a cut text with an excerpt", reduced.New["body"])
			}
		})
	}
}

// TestReduceChangeValues_CutsLongTextAroundTheChange checks a long text of one line that an update changed. Its old
// and new values are each replaced by a TextCut, with the full length of the text and an excerpt that has the first
// character that changed.
func TestReduceChangeValues_CutsLongTextAroundTheChange(t *testing.T) {
	before, after := strings.Repeat("a", 1000), strings.Repeat("z", 1000)
	oldValues := map[string]any{"body": before + "old" + after}
	newValues := map[string]any{"body": before + "brand new" + after}

	reduced := ReduceChangeValues(ChangeOpUpdate, oldValues, newValues, 500)

	for side, tc := range map[string]struct {
		got        any
		wantLength int
		wantInside string
	}{
		"old": {reduced.Old["body"], 2003, "aold"},
		"new": {reduced.New["body"], 2009, "abrand new"},
	} {
		cut, ok := tc.got.(TextCut)
		if !ok {
			t.Fatalf("%s body = %T, want a TextCut", side, tc.got)
		}
		if cut.Length != tc.wantLength || len(cut.Excerpt) != TextCutExcerptChars ||
			!strings.Contains(cut.Excerpt, tc.wantInside) {
			t.Errorf("%s body = %+v, want length %d and a %d-character excerpt holding %q", side, cut, tc.wantLength,
				TextCutExcerptChars, tc.wantInside)
		}
		// The first changed character is at offset 1000, so position 1001: the excerpt must cover it.
		if cut.ExcerptStart > 1001 || cut.ExcerptStart+TextCutExcerptChars <= 1001 {
			t.Errorf("%s excerpt covers positions %d to %d, want it to hold position 1001", side, cut.ExcerptStart,
				cut.ExcerptStart+TextCutExcerptChars-1)
		}
	}
}

// TestReduceChangeValues_InsertAndDeleteCutFromTheStart checks the values of an inserted and of a deleted row:
//   - every column is kept;
//   - a long text is cut to an excerpt that is the start of the text, and has no diff;
//   - lengths are counted in characters, not in bytes.
func TestReduceChangeValues_InsertAndDeleteCutFromTheStart(t *testing.T) {
	long := "é🥖" + strings.Repeat("b\n", 300)
	values := map[string]any{"id": json.Number("7"), "body": long}

	inserted := ReduceChangeValues(ChangeOpInsert, nil, values, 500)
	deleted := ReduceChangeValues(ChangeOpDelete, values, nil, 500)

	if inserted.Old != nil || deleted.New != nil || inserted.Diffs != nil || deleted.Diffs != nil {
		t.Errorf("insert = %+v, delete = %+v; want one side each and no comparison", inserted, deleted)
	}
	for operation, got := range map[string]map[string]any{"insert": inserted.New, "delete": deleted.Old} {
		if got["id"] != json.Number("7") {
			t.Errorf("%s id = %v, want 7", operation, got["id"])
		}
		cut, ok := got["body"].(TextCut)
		if !ok {
			t.Fatalf("%s body = %T, want a TextCut", operation, got["body"])
		}
		if cut.Length != 602 || cut.ExcerptStart != 1 || !strings.HasPrefix(cut.Excerpt, "é🥖b\nb") ||
			len([]rune(cut.Excerpt)) != TextCutExcerptChars {
			t.Errorf("%s body = %+v, want length 602 and a %d-character excerpt from position 1", operation, cut,
				TextCutExcerptChars)
		}
	}
}

// TestCutLongText checks where the excerpt of a cut text is taken, and that the excerpt is never longer than the
// limit above which a text is cut.
func TestCutLongText(t *testing.T) {
	text := strings.Repeat("0123456789", 100)
	for _, tc := range []struct {
		name                 string
		center, maxChars     int
		wantStart, wantChars int
	}{
		{name: "change at the start", center: 0, maxChars: 500, wantStart: 1, wantChars: 200},
		{name: "change in the middle", center: 500, maxChars: 500, wantStart: 401, wantChars: 200},
		{name: "change at the end", center: 999, maxChars: 500, wantStart: 801, wantChars: 200},
		{name: "limit under the excerpt length", center: 500, maxChars: 50, wantStart: 476, wantChars: 50},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cut, ok := cutLongText(text, tc.center, tc.maxChars).(TextCut)
			if !ok {
				t.Fatal("want a TextCut")
			}
			if cut.ExcerptStart != tc.wantStart || len(cut.Excerpt) != tc.wantChars || cut.Length != 1000 {
				t.Errorf("cut = start %d, %d characters, length %d; want start %d, %d characters, length 1000",
					cut.ExcerptStart, len(cut.Excerpt), cut.Length, tc.wantStart, tc.wantChars)
			}
			if want := text[cut.ExcerptStart-1 : cut.ExcerptStart-1+tc.wantChars]; cut.Excerpt != want {
				t.Errorf("excerpt = %q, want the value's characters from position %d", cut.Excerpt, cut.ExcerptStart)
			}
		})
	}

	if got := cutLongText("short", 0, 500); got != "short" {
		t.Errorf("a short text = %v, want it whole", got)
	}
	if got := cutLongText(json.Number("42"), 0, 500); got != json.Number("42") {
		t.Errorf("a number = %v, want it as it is", got)
	}
	if got := cutLongText(nil, 0, 500); got != nil {
		t.Errorf("a NULL = %v, want nil", got)
	}
}

// TestCommonPrefixChars checks that the common start of two texts is counted in characters, and stops at the first
// character that differs.
func TestCommonPrefixChars(t *testing.T) {
	for _, tc := range []struct {
		a, b string
		want int
	}{
		{"", "", 0},
		{"abc", "abc", 3},
		{"abc", "abd", 2},
		{"abc", "ab", 2},
		{"café crème", "café creme", 7},
		{"🥖🥖x", "🥖🥖y", 2},
		{"x", "y", 0},
	} {
		if got := commonPrefixChars(tc.a, tc.b); got != tc.want {
			t.Errorf("commonPrefixChars(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}

// TestTextExcerpts checks the excerpts of two texts:
//   - a short text is returned whole;
//   - the excerpts of two long texts are taken where the texts start to differ, with "…" where a text continues;
//   - characters are counted, not bytes.
func TestTextExcerpts(t *testing.T) {
	if a, b := TextExcerpts("Rye", "Rye loaf", 20); a != "Rye" || b != "Rye loaf" {
		t.Errorf("short texts = %q / %q, want them whole", a, b)
	}

	start, end := strings.Repeat("a", 100), strings.Repeat("z", 100)
	a, b := TextExcerpts(start+"old"+end, start+"new"+end, 10)
	if a != "…aaaaaoldzz…" || b != "…aaaaanewzz…" {
		t.Errorf("excerpts = %q / %q, want the ten characters around the change on each side", a, b)
	}

	a, b = TextExcerpts("mix "+end, "fold "+end, 6)
	if a != "mix zz…" || b != "fold z…" {
		t.Errorf("excerpts at the start = %q / %q, want no … before them", a, b)
	}

	a, b = TextExcerpts(start+"🥖🥖", start+"🥖é", 4)
	if a != "…aa🥖🥖" || b != "…aa🥖é" {
		t.Errorf("excerpts at the end = %q / %q, want four characters and no … after them", a, b)
	}
}
