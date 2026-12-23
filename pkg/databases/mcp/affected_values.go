package mcp

import (
	"github.com/alexandremgo/baguettedb/pkg/databases/appconv"
	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
)

// defaultAffectedValueMaxChars is the longest text value, in characters, an affected row carries whole when the
// server's options leave the limit unset.
const defaultAffectedValueMaxChars = domain.DefaultChangeValueMaxChars

// cutValue replaces a text value that is not sent whole in a row's old or new values. It always gives the length of
// the text, and then either a diff or an excerpt.
//
// A stored value is never a JSON object, so when old_values or new_values holds an object, it is a cutValue.
type cutValue struct {
	// Truncated is always true: it marks the object as a cut value.
	Truncated bool `json:"truncated"`
	// Length is the length of the whole value, in characters.
	Length int `json:"length"`
	// Diff is the diff between the old and the new text, in the unified format. It is only set on the new value of
	// an update, for a text of several lines.
	Diff string `json:"diff,omitempty"`
	// Excerpt is a part of the value. For an update, it is taken around the first character that changed. For an
	// insert or a delete, it is the start of the value. It is empty when the change has a diff.
	Excerpt string `json:"excerpt,omitempty"`
	// ExcerptStart is the position of the first character of Excerpt in the value. It starts at 1, like SQL's
	// substr().
	ExcerptStart int `json:"excerpt_start,omitempty"`
}

// trimAffectedValues returns the old and new values of a row's change, reduced by domain.ReduceChangeValues:
//   - an update only has the columns that changed;
//   - a text of several lines that an update changed is a cutValue with its length, and on the new value its diff;
//   - any other text longer than maxChars characters is a cutValue with its length and an excerpt.
//
// An infinite number is the text "Infinity" or "-Infinity".
//
// It does not modify oldValues and newValues. A side that has no value left is nil.
func trimAffectedValues(operation string, oldValues, newValues map[string]any, maxChars int) (
	trimmedOld, trimmedNew map[string]any,
) {
	reduced := domain.ReduceChangeValues(operation, oldValues, newValues, maxChars)
	trimmedOld, trimmedNew = toCutValues(reduced.Old), toCutValues(reduced.New)
	for column, diff := range reduced.Diffs {
		if cut, ok := trimmedNew[column].(cutValue); ok {
			cut.Diff = domain.FormatUnifiedDiff(diff.Hunks)
			trimmedNew[column] = cut
		}
	}
	return appconv.JSONValues(trimmedOld), appconv.JSONValues(trimmedNew)
}

// toCutValues converts each domain.TextCut found in values to a cutValue. It modifies values and returns it.
func toCutValues(values map[string]any) map[string]any {
	for column, v := range values {
		if cut, ok := v.(domain.TextCut); ok {
			values[column] = cutValue{
				Truncated: true, Length: cut.Length, Excerpt: cut.Excerpt, ExcerptStart: cut.ExcerptStart,
			}
		}
	}
	return values
}
