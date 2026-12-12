package domain

import (
	"fmt"
	"slices"
	"strings"
)

// ReplayingGuard is the condition a trigger that writes a regular table carries, so undo, redo and revert, which
// write back the rows that trigger recorded, do not run it a second time.
const ReplayingGuard = "NOT replaying()"

// TriggerGuards lists the conditions the platform adds to the WHEN of some triggers. Each calls a SQL function that
// only BaguetteDB's connections define, so a database file carrying one breaks, outside BaguetteDB, every write that
// fires the trigger. An export removes them (UnguardTrigger) and an import adds them back (GuardTrigger): a new
// condition of that kind is one more entry here, and one more rule in GuardTrigger.
var TriggerGuards = []string{ReplayingGuard}

// ErrMixedTrigger refuses a trigger whose body writes both a regular table and a virtual one. The regular write must
// be skipped during undo and redo while the virtual one (a full-text index, never in the change log) must run, which
// one trigger cannot do.
var ErrMixedTrigger = fmt.Errorf("%w: this trigger writes both a regular table and a full-text index (virtual "+
	"table): put the index sync in a trigger of its own, so undo and redo can skip the other one",
	ErrUnsupportedStatement)

// GuardTrigger returns the CREATE TRIGGER statement sql with ReplayingGuard added to its WHEN when its body writes a
// regular table: as the whole condition when it has none, after the existing one otherwise, which is kept in
// parentheses. isVirtual reports whether a table name, as written in the body, names a virtual table.
//
// The statement comes back unchanged when the body writes only virtual tables or nothing, when its WHEN already calls
// replaying(), or when its shape is not one this reader follows; SQLite has validated it before. A body writing both
// a regular and a virtual table returns ErrMixedTrigger.
func GuardTrigger(sql string, isVirtual func(name string) bool) (string, error) {
	toks := tokenizeSQL(sql)
	on, begin, end := triggerLayout(toks)
	if on < 0 || begin < 0 || end < 0 {
		return sql, nil
	}

	regular, virtual := false, false
	for _, name := range triggerWriteTargets(toks[begin+1 : end]) {
		if isVirtual(name) {
			virtual = true
		} else {
			regular = true
		}
	}
	switch {
	case !regular:
		return sql, nil
	case virtual:
		return "", ErrMixedTrigger
	}

	when := -1
	for i := on + 1; i < begin; i++ {
		if toks[i].depth == 0 && toks[i].isWord("WHEN") {
			when = i
			break
		}
	}
	if when < 0 {
		insertAt := toks[begin].start
		return sql[:insertAt] + "WHEN " + ReplayingGuard + " " + sql[insertAt:], nil
	}
	for i := when + 1; i+1 < begin; i++ {
		if toks[i].isWord("replaying") && toks[i+1].text == "(" {
			return sql, nil
		}
	}
	exprStart, exprEnd, bodyStart := toks[when+1].start, toks[begin-1].end, toks[begin].start
	return sql[:exprStart] + "(" + sql[exprStart:exprEnd] + ") AND " + ReplayingGuard + " " + sql[bodyStart:], nil
}

// triggerLayout returns the token indexes of a CREATE TRIGGER's ON, of the BEGIN opening its body and of the END
// closing it, or -1 for those it cannot find.
func triggerLayout(toks []sqlToken) (on, begin, end int) {
	on, begin, end = -1, -1, -1
	for i, t := range toks {
		if t.depth != 0 {
			continue
		}
		switch {
		case on < 0 && t.isWord("ON"):
			on = i
		case on >= 0 && begin < 0 && t.isWord("BEGIN"):
			begin = i
		case begin >= 0 && t.isWord("END"):
			end = i // The last END at depth 0 closes the body: a CASE's END comes before it.
		}
	}
	return on, begin, end
}

// triggerWriteTargets returns the names of the tables the statements of a trigger body write, as written (a schema
// prefix dropped, quotes removed), in order.
func triggerWriteTargets(body []sqlToken) []string {
	var targets []string
	for _, stmt := range splitStatements(body) {
		if name, ok := writeTarget(stmt); ok {
			targets = append(targets, name)
		}
	}
	return targets
}

// splitStatements splits a run of tokens on the semicolons outside parentheses, dropping empty statements.
func splitStatements(toks []sqlToken) [][]sqlToken {
	var stmts [][]sqlToken
	start := 0
	for i, t := range toks {
		if t.depth == 0 && t.text == ";" {
			if i > start {
				stmts = append(stmts, toks[start:i])
			}
			start = i + 1
		}
	}
	if start < len(toks) {
		stmts = append(stmts, toks[start:])
	}
	return stmts
}

// writeTarget returns the table an INSERT, REPLACE, UPDATE or DELETE statement writes, or false for any other
// statement.
func writeTarget(stmt []sqlToken) (string, bool) {
	i := 0
	next := func() (sqlToken, bool) {
		if i >= len(stmt) {
			return sqlToken{}, false
		}
		t := stmt[i]
		i++
		return t, true
	}
	// skipConflictClause skips SQLite's conflict clause after INSERT or UPDATE: the OR and its resolution word, as
	// in INSERT OR REPLACE INTO t or UPDATE OR IGNORE t.
	skipConflictClause := func() {
		if i+1 < len(stmt) && stmt[i].isWord("OR") {
			i += 2
		}
	}
	first, ok := next()
	if !ok {
		return "", false
	}
	switch {
	case first.isWord("INSERT"):
		skipConflictClause()
		if t, ok := next(); !ok || !t.isWord("INTO") {
			return "", false
		}
	case first.isWord("REPLACE"):
		if t, ok := next(); !ok || !t.isWord("INTO") {
			return "", false
		}
	case first.isWord("UPDATE"):
		skipConflictClause()
	case first.isWord("DELETE"):
		if t, ok := next(); !ok || !t.isWord("FROM") {
			return "", false
		}
	default:
		return "", false
	}
	name, ok := next()
	if !ok || !name.isName() {
		return "", false
	}
	// A schema prefix, as in INSERT INTO main.loaves_fts: the table is the name after the dot.
	if i+1 < len(stmt) && stmt[i].text == "." && stmt[i+1].isName() {
		name = stmt[i+1]
	}
	return name.name(), true
}

// UnguardTrigger returns the CREATE TRIGGER statement sql without the TriggerGuards condition GuardTrigger added to
// its WHEN: the whole WHEN clause when the guard was all of it, the guard and the parentheses around the original
// condition otherwise. Any other statement, a WHEN that combines a guard differently included, comes back unchanged.
func UnguardTrigger(sql string) string {
	toks := tokenizeSQL(sql)
	on, begin, end := triggerLayout(toks)
	if on < 0 || begin < 0 || end < 0 {
		return sql
	}
	when := -1
	for i := on + 1; i < begin; i++ {
		if toks[i].depth == 0 && toks[i].isWord("WHEN") {
			when = i
			break
		}
	}
	if when < 0 {
		return sql
	}
	expr := toks[when+1 : begin]
	for _, guard := range TriggerGuards {
		words := tokenTexts(tokenizeSQL(guard))
		if spells(expr, words) {
			return sql[:toks[when].start] + sql[toks[begin].start:]
		}
		// The guarded form of an existing condition: ( condition ) AND guard.
		closing := len(expr) - len(words) - 2
		if closing < 1 || expr[0].text != "(" || expr[closing].text != ")" || expr[closing].depth != expr[0].depth ||
			!expr[closing+1].isWord("AND") || !spells(expr[closing+2:], words) {
			continue
		}
		return sql[:expr[0].start] + strings.TrimSpace(sql[expr[0].end:expr[closing].start]) + " " +
			sql[toks[begin].start:]
	}
	return sql
}

// tokenTexts returns the text of each token, in order.
func tokenTexts(toks []sqlToken) []string {
	texts := make([]string, len(toks))
	for i, t := range toks {
		texts[i] = t.text
	}
	return texts
}

// spells reports whether toks are exactly words, in order, each compared ignoring case.
func spells(toks []sqlToken, words []string) bool {
	return slices.EqualFunc(toks, words, func(t sqlToken, w string) bool {
		return strings.EqualFold(t.text, w)
	})
}
