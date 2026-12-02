package domain

import (
	"fmt"
	"slices"
	"strings"
)

// DiffLineKind tells what a comparison of two texts found of a line.
type DiffLineKind string

const (
	// DiffLineSame marks a line both texts hold.
	DiffLineSame DiffLineKind = "same"
	// DiffLineRemoved marks a line of the old text the new one lacks.
	DiffLineRemoved DiffLineKind = "removed"
	// DiffLineAdded marks a line of the new text the old one lacks.
	DiffLineAdded DiffLineKind = "added"
)

// DiffLine is one line of a comparison of two texts.
type DiffLine struct {
	Kind DiffLineKind
	Text string
}

// maxDiffSteps is the most lines, removed and added together, a comparison follows before it gives up. The search
// keeps, for each of them, how far it got on every path: memory grows with the square of this number.
const maxDiffSteps = 1000

// DiffLines tells, line by line, what turns the text before into the text after: the lines kept, removed and added,
// in reading order, with as few removed and added as can be. A changed line comes as its old version removed, then
// its new version added, and so does a run of changed lines.
//
// The second result is false when the texts differ by more than maxDiffSteps lines: no comparison is returned.
func DiffLines(before, after string) ([]DiffLine, bool) {
	a, b := splitLines(before), splitLines(after)
	// The lines both texts start and end with take no searching: only what lies between them does.
	prefix, suffix := commonEnds(a, b)
	midA, midB := a[prefix:len(a)-suffix], b[prefix:len(b)-suffix]

	trace, ok := searchShortestEdit(midA, midB)
	if !ok {
		return nil, false
	}

	lines := make([]DiffLine, 0, max(len(a), len(b))+len(trace))
	for _, text := range a[:prefix] {
		lines = append(lines, DiffLine{Kind: DiffLineSame, Text: text})
	}
	lines = append(lines, removedFirst(walkBack(midA, midB, trace))...)
	for _, text := range a[len(a)-suffix:] {
		lines = append(lines, DiffLine{Kind: DiffLineSame, Text: text})
	}
	return lines, true
}

// splitLines returns the lines of text. An empty text has none, where splitting it would give one empty line.
func splitLines(text string) []string {
	if text == "" {
		return nil
	}
	return strings.Split(text, "\n")
}

// commonEnds returns how many lines a and b share at their start, and how many at their end past those.
func commonEnds(a, b []string) (prefix, suffix int) {
	shorter := min(len(a), len(b))
	for prefix < shorter && a[prefix] == b[prefix] {
		prefix++
	}
	for suffix < shorter-prefix && a[len(a)-1-suffix] == b[len(b)-1-suffix] {
		suffix++
	}
	return prefix, suffix
}

// The search for the shortest edit is Myers' algorithm. Picture a grid with the old lines across and the new lines
// down. A path starts at the top left and must reach the bottom right: a step right removes an old line, a step down
// adds a new line, and where the old and the new line are the same the path slides along the diagonal for free. The
// fewest steps right and down is the smallest set of removed and added lines.
//
// A position is (x, y): x old lines and y new lines consumed. Its diagonal is k = x - y, the lines removed so far
// minus the lines added: a step right goes to diagonal k+1, a step down to k-1, a slide stays on k.
//
// After d steps a path is on a diagonal between -d and d. Several paths with the same number of steps can end on
// one diagonal, at different points of it: the one that got furthest along it has the least left to do and is never
// worse than the others. So one number is kept for each diagonal, the largest x reached there, and y follows as
// x - k.
//
// The search goes in rounds: round d builds, on each diagonal, the furthest path with d steps, from those of round
// d-1. It stops at the first round in which a path reaches the bottom right: that d is the size of the smallest edit.

// stepsDown reports which step brings the furthest path onto diagonal k as its d-th step: down, from diagonal k+1
// (true), or right, from diagonal k-1 (false).
//
// reach holds how far the paths with d-1 steps got: reach[offset+j] is the x reached on diagonal j. A step right
// lands one x further than the path it continues, a step down at the same x: the step is the one that lands
// further, and a step right when both land at the same x.
//
// The paths with d-1 steps are on the diagonals -(d-1) to d-1, so the outermost diagonals have one neighbour only:
// when k is -d the step is down, and when k is d it is right.
func stepsDown(reach []int, offset, k, d int) bool {
	if k == -d {
		return true
	}
	if k == d {
		return false
	}

	// On a tie the step right wins: it lands one x further
	return reach[offset+k+1] > reach[offset+k-1]
}

// searchShortestEdit looks for the path with the fewest removed and added lines between a and b. It returns, for
// each number of steps d it tried, how far the paths with d-1 steps got on the diagonals -d-1 to d+1: the x reached
// on diagonal k sits at index k+d+1. The path itself is read from these, last step first.
//
// The second result is false when no path of at most maxDiffSteps steps exists.
func searchShortestEdit(a, b []string) ([][]int, bool) {
	limit := min(len(a)+len(b), maxDiffSteps)
	offset := limit + 1
	// reach[offset+k] is the largest x a path has reached on diagonal k. A path can be on the diagonals -limit to
	// limit: 2*limit+1 of them. The slice holds one more on each side (-limit-1 and limit+1), so that the last
	// possible round can be saved.
	//
	// Every x starts at 0, and round 0 uses that: it reads diagonal 1, where nothing has been yet, and takes its 0 for
	// a point just above the grid, from which a step down lands on the start, (0, 0).
	reach := make([]int, 2*limit+3)
	// trace[d] is reach as round d found it, cut to the diagonals that round reads: -d-1 to d+1.
	var trace [][]int

	for d := 0; d <= limit; d++ {
		trace = append(trace, slices.Clone(reach[offset-d-1:offset+d+2]))
		// Builds the furthest path with d steps on every diagonal such a path can be on:
		//   - takes one step, right or down, from the neighbour that got further in the round before;
		//   - slides for as long as the next old line and the next new line are the same.
		//
		// The search is over as soon as a path reaches the end of both texts.
		//
		// With r steps right and w steps down, d = r + w and k = r - w, so k = d - 2w: d, d-2, d-4, ..., -d.
		for k := -d; k <= d; k += 2 {
			var x int
			if stepsDown(reach, offset, k, d) {
				x = reach[offset+k+1]
			} else {
				x = reach[offset+k-1] + 1
			}
			y := x - k
			// Slides: moves on in both texts, at no cost, for as long as the next old and new lines are the same.
			for x < len(a) && y < len(b) && a[x] == b[y] {
				x++
				y++
			}
			reach[offset+k] = x
			if x >= len(a) && y >= len(b) {
				return trace, true
			}
		}
	}
	return nil, false
}

// walkBack reads the path a search found, from the end of both texts to their start, and returns its lines in
// reading order.
func walkBack(a, b []string, trace [][]int) []DiffLine {
	var lines []DiffLine
	x, y := len(a), len(b)
	for d, before := range slices.Backward(trace) {
		// before is trace[d]: it starts at diagonal -d-1, so diagonal j sits at index j+d+1 of it.
		offset := d + 1
		k := x - y
		down := stepsDown(before, offset, k, d)
		previousK := k - 1
		if down {
			previousK = k + 1
		}
		previousX := before[offset+previousK]
		previousY := previousX - previousK

		// The slide that ended the step, back to where the step right or down landed.
		slideStart := previousX + 1
		if down {
			slideStart = previousX
		}
		for x > slideStart {
			x, y = x-1, y-1
			lines = append(lines, DiffLine{Kind: DiffLineSame, Text: a[x]})
		}
		// The first round takes no step: it only slides from the start.
		if d > 0 {
			if down {
				lines = append(lines, DiffLine{Kind: DiffLineAdded, Text: b[previousY]})
			} else {
				lines = append(lines, DiffLine{Kind: DiffLineRemoved, Text: a[previousX]})
			}
		}
		x, y = previousX, previousY
	}
	slices.Reverse(lines)
	return lines
}

// removedFirst reorders each run of removed and added lines so that the removed ones come first, each kind in the
// order it had. The lines are reordered in place and returned.
func removedFirst(lines []DiffLine) []DiffLine {
	for start := 0; start < len(lines); {
		if lines[start].Kind == DiffLineSame {
			start++
			continue
		}
		end := start
		for end < len(lines) && lines[end].Kind != DiffLineSame {
			end++
		}
		run := lines[start:end]
		ordered := make([]DiffLine, 0, len(run))
		for _, kind := range []DiffLineKind{DiffLineRemoved, DiffLineAdded} {
			for _, line := range run {
				if line.Kind == kind {
					ordered = append(ordered, line)
				}
			}
		}
		copy(run, ordered)
		start = end
	}
	return lines
}

// DiffHunk is a passage of a comparison: one change or several close to each other, with the kept lines around them.
type DiffHunk struct {
	// OldStart and NewStart are the line numbers, counted from 1, at which the hunk begins in the old and in the new
	// text. They differ once an earlier hunk has added or removed lines.
	OldStart, NewStart int
	Lines              []DiffLine
}

// DiffHunks gathers the changes of a comparison into hunks: each removed or added line with up to context kept lines
// before and after it. Changes whose kept lines touch or overlap share a hunk, and the kept lines further from any
// change are left out. A comparison with no change gives no hunk.
func DiffHunks(lines []DiffLine, context int) []DiffHunk {
	// inHunk[i] tells whether line i goes in a hunk: it is a change, or a kept line within context lines of one.
	inHunk := make([]bool, len(lines))
	for i, line := range lines {
		if line.Kind == DiffLineSame {
			continue
		}
		for j := max(i-context, 0); j <= min(i+context, len(lines)-1); j++ {
			inHunk[j] = true
		}
	}

	var hunks []DiffHunk
	oldLine, newLine := 1, 1
	open := false
	for i, line := range lines {
		if inHunk[i] {
			if !open {
				hunks = append(hunks, DiffHunk{OldStart: oldLine, NewStart: newLine})
			}
			last := &hunks[len(hunks)-1]
			last.Lines = append(last.Lines, line)
		}
		open = inHunk[i]
		if line.Kind != DiffLineAdded {
			oldLine++
		}
		if line.Kind != DiffLineRemoved {
			newLine++
		}
	}
	return hunks
}

// FormatUnifiedDiff writes hunks in the unified diff format, the one `git diff` prints. Each hunk starts with a
// header "@@ -oldStart,oldCount +newStart,newCount @@". Then each line starts with a space when it is unchanged,
// with "-" when it is removed and with "+" when it is added.
//
// As in the unified format, a side that has no line in a hunk gives the line before the hunk as its start: an
// addition at the top of a text has "-0,0".
func FormatUnifiedDiff(hunks []DiffHunk) string {
	var out strings.Builder
	for i, hunk := range hunks {
		oldCount, newCount := 0, 0
		for _, line := range hunk.Lines {
			if line.Kind != DiffLineAdded {
				oldCount++
			}
			if line.Kind != DiffLineRemoved {
				newCount++
			}
		}
		oldStart, newStart := hunk.OldStart, hunk.NewStart
		if oldCount == 0 {
			oldStart--
		}
		if newCount == 0 {
			newStart--
		}
		if i > 0 {
			out.WriteByte('\n')
		}
		fmt.Fprintf(&out, "@@ -%d,%d +%d,%d @@", oldStart, oldCount, newStart, newCount)
		for _, line := range hunk.Lines {
			sign := " "
			switch line.Kind {
			case DiffLineRemoved:
				sign = "-"
			case DiffLineAdded:
				sign = "+"
			}
			out.WriteString("\n" + sign + line.Text)
		}
	}
	return out.String()
}
