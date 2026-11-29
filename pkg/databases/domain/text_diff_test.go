package domain

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

// patch writes a comparison the way a patch does: a sign, then the line.
func patch(lines []DiffLine) []string {
	signs := map[DiffLineKind]string{DiffLineSame: " ", DiffLineRemoved: "-", DiffLineAdded: "+"}
	out := make([]string, len(lines))
	for i, line := range lines {
		out[i] = signs[line.Kind] + line.Text
	}
	return out
}

// steps returns a recipe of count numbered steps, one a line.
func steps(count int) []string {
	lines := make([]string, count)
	for i := range lines {
		lines[i] = fmt.Sprintf("step %d", i+1)
	}
	return lines
}

// TestStepsDown pins how the furthest path on a diagonal takes its last step: down from the diagonal above or right
// from the diagonal below, whichever leaves it further, with only one of them in reach on the outermost diagonals.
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

// TestCommonEnds checks the lines two texts share at their start and at their end, the second never counting a
// line the first already did.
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

// TestDiffLines checks the comparison of two texts line by line: a changed line comes as its old version removed
// then its new one added, a rewritten passage as all its old lines then all its new ones, and changes far apart
// are each found where they are.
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

// TestDiffLines_RebuildsBothTexts checks that a comparison loses nothing: its kept and removed lines are the old
// text, its kept and added lines the new one, whatever the two texts share.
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

// TestDiffLines_FarApartEditsInALongText checks that two edits at the two ends of a very long text are compared:
// the cost follows what changed, not the length of the texts.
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

// TestDiffLines_GivesUpOnTextsTooFarApart checks that two long texts with nothing in common are not compared.
func TestDiffLines_GivesUpOnTextsTooFarApart(t *testing.T) {
	before := strings.Join(steps(maxDiffSteps), "\n")
	after := strings.ReplaceAll(before, "step", "stage")
	if lines, ok := DiffLines(before, after); ok {
		t.Errorf("DiffLines compared two texts %d lines apart: %d lines", 2*maxDiffSteps, len(lines))
	}
}
