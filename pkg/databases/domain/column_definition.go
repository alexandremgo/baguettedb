package domain

import "strings"

// columnDefinition returns the type and the constraints of a column, e.g. "INTEGER NOT NULL CHECK (qty > 0)".
// It reads them in tableBody, the text of a CREATE TABLE from its first parenthesis.
//
// It returns false when tableBody has no such column.
func columnDefinition(tableBody, column string) (string, bool) {
	toks := tokenizeSQL(tableBody)
	start := 1 // the first token is the parenthesis that opens the table
	for i, t := range toks {
		// A column ends at a comma outside other parentheses, or at the parenthesis that closes the table.
		endsColumn := t.text == "," && t.depth == 1 || t.text == ")" && t.depth == 0
		if !endsColumn || i == start {
			continue
		}
		element := toks[start:i]
		start = i + 1
		first, last := element[0], element[len(element)-1]
		if first.isName() && strings.EqualFold(first.name(), column) {
			return strings.TrimSpace(tableBody[first.end:last.end]), true
		}
	}
	return "", false
}
