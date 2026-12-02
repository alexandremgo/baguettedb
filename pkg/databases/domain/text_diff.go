package domain

import (
	"fmt"
	"slices"
	"strings"
)

// DiffLineKind is what happened to a line between two versions of a text: it is unchanged, removed or added.
type DiffLineKind string

const (
	// DiffLineSame is a line that is in both texts.
	DiffLineSame DiffLineKind = "same"
	// DiffLineRemoved is a line that is in the old text and not in the new one.
	DiffLineRemoved DiffLineKind = "removed"
	// DiffLineAdded is a line that is in the new text and not in the old one.
	DiffLineAdded DiffLineKind = "added"
)

// DiffLine is one line of the diff between two texts.
type DiffLine struct {
	Kind DiffLineKind
	Text string
}

// maxDiffSteps is the maximum number of removed and added lines, counted together, that DiffLines accepts. When two
// texts differ by more lines than that, DiffLines stops and returns no diff.
//
// The search keeps some data for each of these lines, so its memory grows with the square of this number.
const maxDiffSteps = 1000

// DiffLines computes the diff between two texts, line by line. It returns every line of both texts, in reading
// order, each marked as unchanged, removed or added. The diff has as few removed and added lines as possible.
//
// A line that changed is returned as two lines: its old version, removed, then its new version, added. When several
// lines in a row changed, all the removed lines come first, then all the added lines.
//
// The second result is false when the two texts differ by more than maxDiffSteps lines. No diff is returned then.
func DiffLines(before, after string) ([]DiffLine, bool) {
	a, b := splitLines(before), splitLines(after)
	// The lines that both texts have at their start and at their end are unchanged. Only the lines between them need
	// to be searched.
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

// splitLines returns the lines of text. It returns no line for an empty text, where strings.Split would return one
// empty line.
func splitLines(text string) []string {
	if text == "" {
		return nil
	}
	return strings.Split(text, "\n")
}

// commonEnds returns the number of lines that a and b have in common at their start (prefix) and at their end
// (suffix). A line counted in prefix is not counted again in suffix.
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

// searchShortestEdit searches for the path with the fewest removed and added lines between a and b.
//
// It returns the trace of the search: one slice for each round d that it ran. That slice is a copy of what the paths
// with d-1 steps had reached, on the diagonals -d-1 to d+1. In it, the x reached on diagonal k is at index k+d+1.
// The path is read from this trace, from its last step back to its first.
//
// The second result is false when there is no path with at most maxDiffSteps steps.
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

// walkBack reads the path that a search found, from its trace. It goes from the end of both texts back to their
// start, and returns the lines of the diff in reading order.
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

		// Goes back along the slide that ended this step, to the point where the step right or down landed.
		slideStart := previousX + 1
		if down {
			slideStart = previousX
		}
		for x > slideStart {
			x, y = x-1, y-1
			lines = append(lines, DiffLine{Kind: DiffLineSame, Text: a[x]})
		}
		// Round 0 has no step: it only slides from the start.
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

// removedFirst reorders lines so that, in each run of removed and added lines, the removed lines come first. The
// removed lines keep their order, and so do the added lines. It modifies lines and returns it.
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

// DiffHunk is one hunk of a diff: the lines that changed, with a few unchanged lines before and after them. Two
// changes close to each other are in the same hunk.
type DiffHunk struct {
	// OldStart and NewStart are the line numbers, counted from 1, at which the hunk begins in the old and in the new
	// text. They differ once an earlier hunk has added or removed lines.
	OldStart, NewStart int
	Lines              []DiffLine
}

// DiffHunks groups the changes of a diff into hunks. Each hunk has the removed and added lines, with at most context
// unchanged lines before and after each of them.
//
// Two changes are in the same hunk when their unchanged lines touch or overlap. The unchanged lines that are far
// from any change are in no hunk. A diff with no change has no hunk.
func DiffHunks(lines []DiffLine, context int) []DiffHunk {
	// inHunk[i] is true when line i goes in a hunk: line i is a change, or it is an unchanged line at most context
	// lines away from a change.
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
// When a hunk has no line on one side, the start written for that side is the line before the hunk, as the unified
// format wants. For example, lines added to an empty text have "-0,0".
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
