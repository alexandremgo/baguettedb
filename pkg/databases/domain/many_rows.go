package domain

import (
	"fmt"
	"slices"
	"strings"
)

// maxBoundValues is how many values SQLite takes in one statement: its default SQLITE_MAX_VARIABLE_NUMBER.
const maxBoundValues = 32766

// insertRows returns the INSERT of rows into table, split into several statements when they hold more values than one
// takes. Each row gives the values of columns, already quoted, in the same order.
func insertRows(table string, columns []string, rows [][]TypedValue) []SQLStatement {
	placeholders := "(" + repeatList("?", len(columns)) + ")"
	var stmts []SQLStatement
	for chunk := range slices.Chunk(rows, maxBoundValues/len(columns)) {
		stmts = append(stmts, SQLStatement{
			SQL: fmt.Sprintf("INSERT INTO %s (%s) VALUES %s",
				QuoteIdentifier(table), strings.Join(columns, ", "), repeatList(placeholders, len(chunk))),
			Args: slices.Concat(chunk...),
		})
	}
	return stmts
}

// deleteRows returns the DELETE of the rows of table with these rowids, split like insertRows.
func deleteRows(table string, rowIDs []TypedValue) []SQLStatement {
	var stmts []SQLStatement
	for chunk := range slices.Chunk(rowIDs, maxBoundValues) {
		stmts = append(stmts, SQLStatement{
			SQL: fmt.Sprintf("DELETE FROM %s WHERE rowid IN (%s)",
				QuoteIdentifier(table), repeatList("?", len(chunk))),
			Args: chunk,
		})
	}
	return stmts
}

// repeatList returns item n times, separated by commas.
func repeatList(item string, n int) string {
	return strings.Join(slices.Repeat([]string{item}, n), ", ")
}

// checkForeignKeysAtCommit makes stmts, one write split into several, check foreign keys when their transaction commits
// instead of after each statement. A row can then reference one that a later statement inserts.
func checkForeignKeysAtCommit(stmts []SQLStatement) []SQLStatement {
	if len(stmts) < 2 {
		return stmts
	}
	return append([]SQLStatement{{SQL: "PRAGMA defer_foreign_keys = ON"}}, stmts...)
}
