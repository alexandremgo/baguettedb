package domain

import "strings"

// CheckConstraintsFromCreateSQL extracts every CHECK constraint expression from a stored CREATE
// statement, in declaration order, covering both column-level and table-level (named or anonymous)
// constraints. SQLite exposes no pragma for CHECK constraints, so the statement text kept in
// sqlite_master is the only introspection source. The statement is read as SQL tokens, so a CHECK
// inside a string literal, a quoted identifier or a comment never matches, and the parenthesis
// balancing honors them too. Returns nil when the statement declares no CHECK; a CHECK whose
// parenthesis never closes ends the list with the constraints completed before it.
func CheckConstraintsFromCreateSQL(createSQL string) []string {
	var checks []string
	toks := tokenizeSQL(createSQL)
	for i := 0; i+1 < len(toks); i++ {
		if !toks[i].isWord("CHECK") || toks[i+1].text != "(" {
			continue
		}
		open := toks[i+1]
		closing := -1
		for j := i + 2; j < len(toks); j++ {
			if toks[j].text == ")" && toks[j].depth == open.depth {
				closing = j
				break
			}
		}
		if closing < 0 {
			return checks
		}
		checks = append(checks, strings.TrimSpace(createSQL[open.end:toks[closing].start]))
		i = closing
	}
	return checks
}
