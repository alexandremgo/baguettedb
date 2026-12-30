package domain

import (
	"strings"
	"testing"
)

// TestInsertRows_StaysUnderTheValueLimit checks that no statement holds more values than SQLite takes, that together
// they hold every row once and in order, and that rows that fit in one statement stay in one.
func TestInsertRows_StaysUnderTheValueLimit(t *testing.T) {
	const columns = 4
	most := maxBoundValues / columns
	for rowCount, want := range map[int]int{0: 0, 1: 1, most: 1, most + 1: 2, 3 * most: 3} {
		rows := make([][]TypedValue, rowCount)
		for i := range rows {
			rows[i] = []TypedValue{IntegerValue(int64(i)), NullValue(), NullValue(), NullValue()}
		}
		stmts := insertRows("loaves", []string{"id", "a", "b", "c"}, rows)
		if len(stmts) != want {
			t.Errorf("%d rows gave %d statements, want %d", rowCount, len(stmts), want)
		}
		var next int64
		for _, stmt := range stmts {
			if len(stmt.Args) > maxBoundValues || strings.Count(stmt.SQL, "?") != len(stmt.Args) {
				t.Errorf("%d rows: a statement has %d placeholders and %d values, want the same, at most %d",
					rowCount, strings.Count(stmt.SQL, "?"), len(stmt.Args), maxBoundValues)
			}
			for i := 0; i < len(stmt.Args); i += columns {
				if stmt.Args[i].Value != next {
					t.Fatalf("%d rows: got row %v, want %d", rowCount, stmt.Args[i].Value, next)
				}
				next++
			}
		}
		if next != int64(rowCount) {
			t.Errorf("the statements hold %d rows, want %d", next, rowCount)
		}
	}
}

// TestGenerateBatchRevertSQL_ManyInserts_SplitsTheDelete checks that reverting more inserts than SQLite takes values in
// one statement gives several DELETEs, which check foreign keys at the commit.
func TestGenerateBatchRevertSQL_ManyInserts_SplitsTheDelete(t *testing.T) {
	entries := make([]*ChangeLogEntry, maxBoundValues+1)
	for i := range entries {
		entries[i] = &ChangeLogEntry{Kind: ChangeKindDML, TableName: "loaves", Operation: ChangeOpInsert, RowID: "1"}
	}
	stmts, err := GenerateBatchRevertSQL(entries)
	if err != nil {
		t.Fatalf("GenerateBatchRevertSQL: %v", err)
	}
	if len(stmts) != 3 {
		t.Fatalf("%d statements, want a PRAGMA and two DELETEs", len(stmts))
	}
	if want := "PRAGMA defer_foreign_keys = ON"; stmts[0].SQL != want {
		t.Errorf("first statement = %q, want %q", stmts[0].SQL, want)
	}
	if want := `DELETE FROM "loaves" WHERE rowid IN (?)`; stmts[2].SQL != want {
		t.Errorf("last statement = %q, want %q", stmts[2].SQL, want)
	}
}
