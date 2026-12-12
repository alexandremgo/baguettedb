package domain

import (
	"fmt"
)

// ReplayingGuard is the condition a trigger that writes a regular table carries, so undo, redo and revert, which
// write back the rows that trigger recorded, do not run it a second time.
const ReplayingGuard = "NOT replaying()"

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
