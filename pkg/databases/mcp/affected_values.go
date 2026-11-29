package mcp

import "github.com/alexandremgo/baguettedb/pkg/databases/domain"

// defaultAffectedValueMaxChars is the longest text value, in characters, an affected row carries whole when the
// server's options leave the limit unset.
const defaultAffectedValueMaxChars = 500

// cutValue stands in an affected row for a text value longer than the answer carries whole. A stored value is never
// a JSON object, so an object in old_values or new_values always is one of these.
type cutValue struct {
	// Truncated is always true: it marks the object as a cut value.
	Truncated bool `json:"truncated"`
	// Length is the length of the whole value, in characters.
	Length int `json:"length"`
	// Excerpt is a passage of the value: around the first character that changed when the row was updated, from
	// the start of the value otherwise.
	Excerpt string `json:"excerpt"`
	// ExcerptStart is the position of the excerpt's first character in the value, counted from 1 as SQL's substr()
	// counts.
	ExcerptStart int `json:"excerpt_start"`
}

// trimAffectedValues returns the old and new values an affected row answers with, shortened from the logged ones as
// domain.ReduceChangeValues describes: for an update the columns that changed only, and a text longer than maxChars
// characters as a cutValue.
//
// The maps passed in are left untouched; a side with nothing left to show comes back nil.
func trimAffectedValues(operation string, oldValues, newValues map[string]any, maxChars int) (
	trimmedOld, trimmedNew map[string]any,
) {
	reduced := domain.ReduceChangeValues(operation, oldValues, newValues, maxChars)
	return toCutValues(reduced.Old), toCutValues(reduced.New)
}

// toCutValues replaces, in values, each text the domain cut by its cutValue, and returns values.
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
