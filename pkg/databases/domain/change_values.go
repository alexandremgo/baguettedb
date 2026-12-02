package domain

import (
	"maps"
	"reflect"
	"strings"
	"unicode/utf8"
)

// DefaultChangeValueMaxChars is the default limit, in characters, above which a text is cut when the values of a
// change are reduced.
const DefaultChangeValueMaxChars = 500

// TextCutExcerptChars is the length, in characters, of the excerpt of a cut text.
const TextCutExcerptChars = 200

// TextDiffMaxChars is the maximum size of a diff, counted as the characters of all the lines of its hunks. A bigger
// diff is not returned: it would be about as heavy as the two texts it compares.
const TextDiffMaxChars = 2000

// diffContextLines is the number of unchanged lines that a diff shows before and after each change.
const diffContextLines = 3

// TextCut replaces a text that is not sent whole in the reduced values of a change.
type TextCut struct {
	// Length is the length of the whole text, in characters.
	Length int
	// Excerpt is a part of the text. For an update, it is taken around the first character that changed. For an
	// insert or a delete, it is the start of the text.
	//
	// Excerpt is empty when the change has a diff for this column: the diff already shows what changed.
	Excerpt string
	// ExcerptStart is the position of the first character of Excerpt in the text. It starts at 1, like SQL's
	// substr(). It is 0 when Excerpt is empty.
	ExcerptStart int
}

// TextDiff is the diff between the old and the new text of a column. It only holds the hunks, not the unchanged
// lines far from a change.
type TextDiff struct {
	Hunks []DiffHunk
	// OldLines and NewLines are the total number of lines of the old and of the new text.
	OldLines, NewLines int
}

// ReducedValues holds the values of a row's change, reduced to what changed.
type ReducedValues struct {
	// Old and New are the values of the row before and after the change. A text that is not sent whole is a TextCut.
	Old, New map[string]any
	// Diffs has, for each text column that has a diff, the diff between its old and new text. It is nil when no
	// column has a diff.
	Diffs map[string]TextDiff
}

// ReduceChangeValues reduces the old and new values of a row's change to what changed. It does not modify oldValues
// and newValues.
//
// For an update, it only keeps the columns that changed. A column that is only in oldValues or only in newValues
// counts as changed.
//
// A text of several lines that an update changed gets a diff:
//   - the diff goes in Diffs;
//   - the old and the new text are each replaced by a TextCut with only its Length.
//
// The diff is not used when it is bigger than TextDiffMaxChars, or when the two texts are too different to be
// compared. The text is then handled like any other text.
//
// Any other text longer than maxChars characters is replaced by a TextCut with an excerpt:
//   - for an update, the excerpt is around the first character that differs between the old and the new text;
//   - for an insert or a delete, the excerpt is the start of the text.
//
// Old or New is nil when it has no value left.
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
		oldText, oldIsText := oldValue.(string)
		newText, newIsText := newValue.(string)
		bothText := oldIsText && newIsText

		if bothText && (strings.Contains(oldText, "\n") || strings.Contains(newText, "\n")) {
			if diff, ok := diffWithin(oldText, newText, TextDiffMaxChars); ok {
				if reduced.Diffs == nil {
					reduced.Diffs = make(map[string]TextDiff)
				}
				reduced.Diffs[column] = diff
				reduced.Old[column] = TextCut{Length: utf8.RuneCountInString(oldText)}
				reduced.New[column] = TextCut{Length: utf8.RuneCountInString(newText)}
				continue
			}
		}

		// The excerpts of the old and of the new text are taken at the same place: where the two texts start to differ.
		center := 0
		if bothText && (isLongText(oldValue, maxChars) || isLongText(newValue, maxChars)) {
			center = commonPrefixChars(oldText, newText)
		}
		reduced.Old[column] = cutLongText(oldValue, center, maxChars)
		if inNew {
			reduced.New[column] = cutLongText(newValue, center, maxChars)
		}
	}
	for column, newValue := range reduced.New {
		// A column that is only in New (every column of an insert) has no old text: its excerpt is the start of the
		// text. The other columns were handled in the loop above.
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

// sameRecordedValue reports whether two values recorded for the same column are the same value.
//
// Two values that are deeply equal are the same. So are a JSON array or object and the text of that JSON: the change
// log can record a value stored from a JSON function as an array on one side and as text on the other.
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

// diffWithin computes the diff between two texts, with diffContextLines unchanged lines around each change.
//
// The second result is false when the diff cannot be used:
//   - the two texts are too different to be compared;
//   - nothing changed;
//   - the lines of the hunks have more than maxChars characters in total.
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

// cutLongText returns v unchanged, except when v is a text longer than maxChars characters. It then returns a
// TextCut, with an excerpt taken around the character at offset center (counted from 0).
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

// TextExcerpts returns an excerpt of textA and an excerpt of textB, each of at most maxChars characters. Both are
// taken at the same place: around the first character where the two texts differ.
//
// A text that has at most maxChars characters is returned whole. An excerpt has "…" on each side where the text
// continues.
func TextExcerpts(textA, textB string, maxChars int) (excerptA, excerptB string) {
	center := commonPrefixChars(textA, textB)
	return excerptAround(textA, center, maxChars), excerptAround(textB, center, maxChars)
}

// excerptAround returns the part of text of at most maxChars characters around the character at offset center
// (counted from 0), with "…" on each side where the text continues. It returns text whole when it is short enough.
func excerptAround(text string, center, maxChars int) string {
	chars := []rune(text)
	if len(chars) <= maxChars {
		return text
	}
	// The excerpt stays inside the text: it starts with the text when the center is near the start, and ends with
	// it when the center is near the end.
	start := max(min(center-maxChars/2, len(chars)-maxChars), 0)
	end := start + maxChars
	excerpt := string(chars[start:end])
	if start > 0 {
		excerpt = "…" + excerpt
	}
	if end < len(chars) {
		excerpt += "…"
	}
	return excerpt
}

// isLongText reports whether v is a text longer than maxChars characters.
func isLongText(v any, maxChars int) bool {
	text, ok := v.(string)
	// A text has at least as many bytes as characters. So when its bytes are within the limit, its characters are
	// too, and they do not need to be counted.
	return ok && len(text) > maxChars && utf8.RuneCountInString(text) > maxChars
}

// commonPrefixChars returns the number of characters that a and b have in common at their start. It is also the
// offset (counted from 0) of the first character that differs.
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
