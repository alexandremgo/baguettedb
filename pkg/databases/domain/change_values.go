package domain

import (
	"maps"
	"reflect"
	"unicode/utf8"
)

// TextCutExcerptChars is the length, in characters, of the excerpt a cut text keeps.
const TextCutExcerptChars = 200

// diffContextLines is how many kept lines a text's diff shows before and after each change.
const diffContextLines = 3

// TextCut stands in a row's reduced values for a text longer than they carry whole.
type TextCut struct {
	// Length is the length of the whole value, in characters.
	Length int
	// Excerpt is a passage of the value: around the first character that changed when the row was updated, from the
	// start of the value otherwise.
	Excerpt string
	// ExcerptStart is the position of the excerpt's first character in the value, counted from 1 as SQL's substr()
	// counts.
	ExcerptStart int
}

// TextDiff is the comparison of a column's old and new text, reduced to its changes.
type TextDiff struct {
	Hunks []DiffHunk
	// OldLines and NewLines are the number of lines of the whole old and new text.
	OldLines, NewLines int
}

// ReducedValues is what the change of a row shows of its values: shorter than the logged ones, for an answer that
// tells what changed without carrying every value whole.
type ReducedValues struct {
	// Old and New hold the row's values before and after the change. A text too long to carry whole is a TextCut.
	Old, New map[string]any
	// Diffs holds, by column, the line-by-line comparison of the long texts an update changed. A column whose texts
	// were not compared has none, and the map is nil when no column has one.
	Diffs map[string]TextDiff
}

// ReduceChangeValues returns what the change of a row shows of its old and new values, shortened from the logged
// ones.
//
// For an update, only the columns whose value changed are kept: a column absent from one side counts as changed.
//
// In every operation, a text longer than maxChars characters is replaced by a TextCut. Its excerpt is centred on the
// first character that differs between the old and the new text when both are text, and starts the value otherwise.
//
// A long text an update changed is also compared with its old version line by line. The comparison is returned when
// its changed lines and those around them hold no more than twice maxChars characters, what the two texts would
// weigh at most if carried whole: a text of one long line, or one rewritten throughout, has none.
//
// The maps passed in are left untouched; a side with nothing left to show comes back nil.
func ReduceChangeValues(operation string, oldValues, newValues map[string]any, maxChars int) ReducedValues {
	reduced := ReducedValues{Old: maps.Clone(oldValues), New: maps.Clone(newValues)}
	if operation == ChangeOpUpdate {
		for column, oldValue := range oldValues {
			if newValue, ok := newValues[column]; ok && sameRecordedValue(oldValue, newValue) {
				delete(reduced.Old, column)
				delete(reduced.New, column)
			}
		}
	}

	for column, oldValue := range reduced.Old {
		newValue, inNew := reduced.New[column]
		// The position of the change only serves to place an excerpt, so it is looked for when a side gets cut.
		center := 0
		if isLongText(oldValue, maxChars) || isLongText(newValue, maxChars) {
			oldText, oldIsText := oldValue.(string)
			newText, newIsText := newValue.(string)
			if oldIsText && newIsText {
				center = commonPrefixChars(oldText, newText)
				if diff, ok := diffWithin(oldText, newText, 2*maxChars); ok {
					if reduced.Diffs == nil {
						reduced.Diffs = make(map[string]TextDiff)
					}
					reduced.Diffs[column] = diff
				}
			}
		}
		reduced.Old[column] = cutLongText(oldValue, center, maxChars)
		if inNew {
			reduced.New[column] = cutLongText(newValue, center, maxChars)
		}
	}
	for column, newValue := range reduced.New {
		// A column logged on the new side only (every column of an insert) has no old text to compare with: its
		// excerpt starts the value. The other columns were cut together with their old value above.
		if _, ok := reduced.Old[column]; !ok {
			reduced.New[column] = cutLongText(newValue, 0, maxChars)
		}
	}

	if len(reduced.Old) == 0 {
		reduced.Old = nil
	}
	if len(reduced.New) == 0 {
		reduced.New = nil
	}
	return reduced
}

// sameRecordedValue reports whether two values recorded for one column are the same value. A value stored from a
// JSON function is recorded as an array or an object on one side and as the text holding that JSON on the other:
// those are one value.
func sameRecordedValue(a, b any) bool {
	if reflect.DeepEqual(a, b) {
		return true
	}
	if text, ok := a.(string); ok {
		return sameJSON(text, b)
	}
	if text, ok := b.(string); ok {
		return sameJSON(text, a)
	}
	return false
}

// diffWithin compares two texts line by line and returns their changes with the lines around them. The second result
// is false when the texts could not be compared, when nothing changed, or when the lines to show hold more than
// maxChars characters.
func diffWithin(oldText, newText string, maxChars int) (TextDiff, bool) {
	lines, ok := DiffLines(oldText, newText)
	if !ok {
		return TextDiff{}, false
	}
	hunks := DiffHunks(lines, diffContextLines)
	if len(hunks) == 0 {
		return TextDiff{}, false
	}

	diff := TextDiff{Hunks: hunks}
	for _, line := range lines {
		if line.Kind != DiffLineAdded {
			diff.OldLines++
		}
		if line.Kind != DiffLineRemoved {
			diff.NewLines++
		}
	}
	chars := 0
	for _, hunk := range hunks {
		for _, line := range hunk.Lines {
			chars += utf8.RuneCountInString(line.Text)
		}
	}
	return diff, chars <= maxChars
}

// cutLongText returns v as it is unless it is a text longer than maxChars characters, which it replaces by a TextCut
// whose excerpt is centred on the character at offset center (counted from 0).
func cutLongText(v any, center, maxChars int) any {
	if !isLongText(v, maxChars) {
		return v
	}
	chars := []rune(v.(string))
	// An excerpt never exceeds the limit it stands in for.
	excerptChars := max(min(TextCutExcerptChars, maxChars), 0)
	// Keeps the excerpt inside the value: it ends with the value when the change is near the end, and starts with it
	// when the change is near the start.
	start := max(min(center-excerptChars/2, len(chars)-excerptChars), 0)
	end := start + excerptChars
	return TextCut{Length: len(chars), Excerpt: string(chars[start:end]), ExcerptStart: start + 1}
}

// isLongText reports whether v is a text longer than maxChars characters.
func isLongText(v any, maxChars int) bool {
	text, ok := v.(string)
	// A text has at least as many bytes as characters, so one within the limit in bytes needs no counting.
	return ok && len(text) > maxChars && utf8.RuneCountInString(text) > maxChars
}

// commonPrefixChars returns how many leading characters a and b share: the offset, counted from 0, of the first
// character that differs.
func commonPrefixChars(a, b string) int {
	count := 0
	for len(a) > 0 && len(b) > 0 {
		charA, sizeA := utf8.DecodeRuneInString(a)
		charB, sizeB := utf8.DecodeRuneInString(b)
		if charA != charB || sizeA != sizeB {
			return count
		}
		a, b = a[sizeA:], b[sizeB:]
		count++
	}
	return count
}
