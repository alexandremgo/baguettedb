package domain

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

// patch writes each line of a diff as a patch does: a sign (" ", "-" or "+"), then the text of the line.
func patch(lines []DiffLine) []string {
	signs := map[DiffLineKind]string{DiffLineSame: " ", DiffLineRemoved: "-", DiffLineAdded: "+"}
	out := make([]string, len(lines))
	for i, line := range lines {
		out[i] = signs[line.Kind] + line.Text
	}
	return out
}

// steps returns count lines, "step 1" to "step <count>", to build a text of several lines.
func steps(count int) []string {
	lines := make([]string, count)
	for i := range lines {
		lines[i] = fmt.Sprintf("step %d", i+1)
	}
	return lines
}

// TestStepsDown checks which step stepsDown chooses to get onto a diagonal:
//   - down from the diagonal above, or right from the diagonal below, whichever lands further;
//   - right when both land at the same place;
//   - the only possible one on the two outermost diagonals.
func TestStepsDown(t *testing.T) {
	// reach[offset+j] is the x reached on diagonal j, for j from -3 to 3.
	const offset = 3
	tests := []struct {
		name  string
		reach []int
		k, d  int
		want  bool
	}{
		{"the lowest diagonal is only reached by a step down", []int{0, 0, 9, 0, 1, 0, 0}, -2, 2, true},
		{"the highest diagonal is only reached by a step right", []int{0, 0, 1, 0, 9, 0, 0}, 2, 2, false},
		{"the diagonal above got further: down", []int{0, 0, 2, 0, 5, 0, 0}, 0, 2, true},
		{"the diagonal below got further: right", []int{0, 0, 5, 0, 2, 0, 0}, 0, 2, false},
		{"both got as far: right, which gains one more", []int{0, 0, 4, 0, 4, 0, 0}, 0, 2, false},
		{"the first round starts from the diagonal above", []int{0, 0, 0, 0, 0, 0, 0}, 0, 0, true},
		{"off the middle, the diagonal above got further: down", []int{0, 0, 0, 3, 0, 6, 0}, 1, 3, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := stepsDown(tt.reach, offset, tt.k, tt.d); got != tt.want {
				t.Errorf("stepsDown(k=%d, d=%d) = %v, want %v", tt.k, tt.d, got, tt.want)
			}
		})
	}
}

// TestCommonEnds checks the number of lines that two texts have in common at their start and at their end, and that
// a line counted at the start is not counted again at the end.
func TestCommonEnds(t *testing.T) {
	tests := []struct {
		name           string
		a, b           []string
		prefix, suffix int
	}{
		{"a change in the middle", []string{"mix", "shape", "bake"}, []string{"mix", "fold", "bake"}, 1, 1},
		{"nothing in common", []string{"mix"}, []string{"bake"}, 0, 0},
		{"the same lines", []string{"mix", "bake"}, []string{"mix", "bake"}, 2, 0},
		{"a repeated line added", []string{"fold", "fold"}, []string{"fold", "fold", "fold"}, 2, 0},
		{"an empty text", nil, []string{"mix"}, 0, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			prefix, suffix := commonEnds(tt.a, tt.b)
			if prefix != tt.prefix || suffix != tt.suffix {
				t.Errorf("commonEnds = (%d, %d), want (%d, %d)", prefix, suffix, tt.prefix, tt.suffix)
			}
		})
	}
}

// TestDiffLines checks the diff between two texts:
//   - a line that changed is its old version, removed, then its new version, added;
//   - when several lines in a row changed, all the removed lines come before the added ones;
//   - two changes far from each other are each found at their place.
func TestDiffLines(t *testing.T) {
	tests := []struct {
		name          string
		before, after string
		want          []string
	}{
		{
			"a changed line",
			"# Sourdough\nfeed the starter at 8am\nbake",
			"# Sourdough\nfeed the starter at 9am\nbake",
			[]string{" # Sourdough", "-feed the starter at 8am", "+feed the starter at 9am", " bake"},
		},
		{"an added line", "mix\nbake", "mix\nproof\nbake", []string{" mix", "+proof", " bake"}},
		{"a removed line", "mix\nproof\nbake", "mix\nbake", []string{" mix", "-proof", " bake"}},
		{
			"a rewritten passage",
			"mix\nshape\nscore\nbake",
			"mix\nfold\nrest\nbake",
			[]string{" mix", "-shape", "-score", "+fold", "+rest", " bake"},
		},
		{
			"changes at both ends",
			"mix\nautolyse\nfold\nproof\nbake",
			"weigh\nautolyse\nfold\nproof\ncool",
			[]string{"-mix", "+weigh", " autolyse", " fold", " proof", "-bake", "+cool"},
		},
		{
			"a line moved down",
			"score\nmix\nshape\nbake",
			"mix\nshape\nscore\nbake",
			[]string{"-score", " mix", " shape", "+score", " bake"},
		},
		{"the same text", "mix\nbake", "mix\nbake", []string{" mix", " bake"}},
		{"a text that was empty", "", "mix\nbake", []string{"+mix", "+bake"}},
		{"a text emptied", "mix\nbake", "", []string{"-mix", "-bake"}},
		{"two empty texts", "", "", []string{}},
		{"a trailing line break added", "mix", "mix\n", []string{" mix", "+"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			lines, ok := DiffLines(tt.before, tt.after)
			if !ok {
				t.Fatal("DiffLines gave up")
			}
			if got := patch(lines); !slices.Equal(got, tt.want) {
				t.Errorf("DiffLines =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(tt.want, "\n"))
			}
		})
	}
}

// TestDiffLines_RebuildsBothTexts checks that a diff loses no line, on many generated pairs of texts: its unchanged
// and removed lines are the old text, and its unchanged and added lines are the new text.
func TestDiffLines_RebuildsBothTexts(t *testing.T) {
	words := []string{"mix", "fold", "rest", "shape", "score", "bake", "cool", ""}
	// A fixed sequence stands in for chance, so a failure repeats.
	seed := uint32(7)
	next := func(limit int) int {
		seed = seed*1664525 + 1013904223
		return int(seed>>16) % limit
	}
	text := func() string {
		lines := make([]string, next(12))
		for i := range lines {
			lines[i] = words[next(len(words))]
		}
		return strings.Join(lines, "\n")
	}

	for round := range 500 {
		before, after := text(), text()
		lines, ok := DiffLines(before, after)
		if !ok {
			t.Fatalf("round %d: DiffLines gave up on %q and %q", round, before, after)
		}
		var old, now []string
		for _, line := range lines {
			if line.Kind != DiffLineAdded {
				old = append(old, line.Text)
			}
			if line.Kind != DiffLineRemoved {
				now = append(now, line.Text)
			}
		}
		if !slices.Equal(old, splitLines(before)) || !slices.Equal(now, splitLines(after)) {
			t.Fatalf("round %d: the comparison of %q and %q rebuilds %q and %q", round, before, after, old, now)
		}
	}
}

// TestDiffLines_FarApartEditsInALongText checks that two edits at the two ends of a very long text get a diff: the
// cost of the search depends on how much changed, not on the length of the texts.
func TestDiffLines_FarApartEditsInALongText(t *testing.T) {
	before := steps(50_000)
	after := slices.Clone(before)
	after[0], after[len(after)-1] = "weigh the flour", "cool on a rack"

	lines, ok := DiffLines(strings.Join(before, "\n"), strings.Join(after, "\n"))
	if !ok {
		t.Fatal("DiffLines gave up")
	}
	changed := slices.DeleteFunc(lines, func(line DiffLine) bool { return line.Kind == DiffLineSame })
	want := []string{"-step 1", "+weigh the flour", "-step 50000", "+cool on a rack"}
	if got := patch(changed); !slices.Equal(got, want) {
		t.Errorf("changed lines = %q, want %q", got, want)
	}
}

// TestDiffLines_GivesUpOnTextsTooFarApart checks that DiffLines returns no diff for two long texts that have no
// line in common.
func TestDiffLines_GivesUpOnTextsTooFarApart(t *testing.T) {
	before := strings.Join(steps(maxDiffSteps), "\n")
	after := strings.ReplaceAll(before, "step", "stage")
	if lines, ok := DiffLines(before, after); ok {
		t.Errorf("DiffLines compared two texts %d lines apart: %d lines", 2*maxDiffSteps, len(lines))
	}
}

// TestDiffHunks checks how the changes of a diff are grouped into hunks:
//   - a hunk has the change and the unchanged lines around it, and starts at the right line of each text;
//   - two changes close to each other are in one hunk;
//   - two changes far from each other are in two hunks.
func TestDiffHunks(t *testing.T) {
	recipe := steps(20)
	edit := func(change func(lines []string) []string) []DiffLine {
		lines, ok := DiffLines(strings.Join(recipe, "\n"), strings.Join(change(slices.Clone(recipe)), "\n"))
		if !ok {
			t.Fatal("DiffLines gave up")
		}
		return lines
	}

	t.Run("a change with the lines around it", func(t *testing.T) {
		hunks := DiffHunks(edit(func(lines []string) []string {
			lines[9] = "rest the dough"
			return lines
		}), 2)
		if len(hunks) != 1 || hunks[0].OldStart != 8 || hunks[0].NewStart != 8 {
			t.Fatalf("hunks = %+v, want one starting at line 8 of both texts", hunks)
		}
		want := []string{" step 8", " step 9", "-step 10", "+rest the dough", " step 11", " step 12"}
		if got := patch(hunks[0].Lines); !slices.Equal(got, want) {
			t.Errorf("hunk = %q, want %q", got, want)
		}
	})

	t.Run("a change at the start has no line before it", func(t *testing.T) {
		hunks := DiffHunks(edit(func(lines []string) []string {
			return append([]string{"weigh the flour"}, lines...)
		}), 2)
		want := []string{"+weigh the flour", " step 1", " step 2"}
		if len(hunks) != 1 || hunks[0].OldStart != 1 || hunks[0].NewStart != 1 ||
			!slices.Equal(patch(hunks[0].Lines), want) {
			t.Errorf("hunks = %+v, want one from line 1 holding %q", hunks, want)
		}
	})

	t.Run("two changes whose kept lines touch share a hunk", func(t *testing.T) {
		hunks := DiffHunks(edit(func(lines []string) []string {
			lines[4], lines[8] = "fold", "shape"
			return lines
		}), 2)
		if len(hunks) != 1 || hunks[0].OldStart != 3 || len(hunks[0].Lines) != 11 {
			t.Errorf("hunks = %+v, want one of 11 lines starting at line 3", hunks)
		}
	})

	t.Run("two distant changes are apart, each where its text has it", func(t *testing.T) {
		hunks := DiffHunks(edit(func(lines []string) []string {
			lines[14] = "score"
			return slices.Delete(lines, 2, 3)
		}), 1)
		if len(hunks) != 2 {
			t.Fatalf("hunks = %+v, want two", hunks)
		}
		// The line removed by the first hunk shifts the second one up in the new text.
		if hunks[0].OldStart != 2 || hunks[0].NewStart != 2 || hunks[1].OldStart != 14 || hunks[1].NewStart != 13 {
			t.Errorf("starts = %d/%d and %d/%d, want 2/2 and 14/13",
				hunks[0].OldStart, hunks[0].NewStart, hunks[1].OldStart, hunks[1].NewStart)
		}
	})

	t.Run("no change gives no hunk", func(t *testing.T) {
		if hunks := DiffHunks(edit(func(lines []string) []string { return lines }), 3); len(hunks) != 0 {
			t.Errorf("hunks = %+v, want none", hunks)
		}
	})
}

// TestFormatUnifiedDiff checks the unified format of a diff: each hunk has a header with the start and the number
// of lines on each side, then its lines, each with its sign.
func TestFormatUnifiedDiff(t *testing.T) {
	recipe := steps(20)
	edited := slices.Clone(recipe)
	edited[14] = "score"
	edited = slices.Delete(edited, 2, 3)
	lines, ok := DiffLines(strings.Join(recipe, "\n"), strings.Join(edited, "\n"))
	if !ok {
		t.Fatal("DiffLines gave up")
	}

	got := FormatUnifiedDiff(DiffHunks(lines, 1))
	want := "@@ -2,3 +2,2 @@\n step 2\n-step 3\n step 4\n" +
		"@@ -14,3 +13,3 @@\n step 14\n-step 15\n+score\n step 16"
	if got != want {
		t.Errorf("unified diff =\n%s\nwant\n%s", got, want)
	}

	// A text that was empty has no old line: the hunk starts after line 0 of the old text.
	added, _ := DiffLines("", "mix\nbake")
	if got, want := FormatUnifiedDiff(DiffHunks(added, 3)), "@@ -0,0 +1,2 @@\n+mix\n+bake"; got != want {
		t.Errorf("unified diff of an addition to an empty text = %q, want %q", got, want)
	}
}
