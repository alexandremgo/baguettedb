package domain

import (
	"errors"
	"strings"
	"testing"
)

// TestGuardTrigger checks which triggers get the replaying guard and where it lands: added as the whole WHEN, kept
// after an existing WHEN in parentheses, or left out for triggers that write only virtual tables, write nothing, or
// already call replaying().
func TestGuardTrigger(t *testing.T) {
	isVirtual := func(name string) bool { return strings.EqualFold(name, "loaves_fts") }
	tests := []struct {
		name string
		sql  string
		want string
	}{
		{
			name: "regular write, no WHEN",
			sql:  "CREATE TRIGGER t AFTER DELETE ON loaves BEGIN INSERT INTO loaf_log (note) VALUES (old.name); END",
			want: "CREATE TRIGGER t AFTER DELETE ON loaves WHEN NOT replaying() BEGIN " +
				"INSERT INTO loaf_log (note) VALUES (old.name); END",
		},
		{
			name: "regular write after FOR EACH ROW",
			sql:  "CREATE TRIGGER t AFTER INSERT ON loaves FOR EACH ROW BEGIN UPDATE stock SET n = n - 1; END",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves FOR EACH ROW WHEN NOT replaying() BEGIN " +
				"UPDATE stock SET n = n - 1; END",
		},
		{
			name: "existing WHEN kept in parentheses",
			sql: "CREATE TRIGGER t AFTER UPDATE OF price ON loaves WHEN old.price IS NOT new.price OR new.qty > 0\n" +
				"BEGIN INSERT INTO price_log (p) VALUES (new.price); END",
			want: "CREATE TRIGGER t AFTER UPDATE OF price ON loaves WHEN (old.price IS NOT new.price OR new.qty > 0) " +
				"AND NOT replaying() BEGIN INSERT INTO price_log (p) VALUES (new.price); END",
		},
		{
			name: "WHEN with a CASE",
			sql: "CREATE TRIGGER t AFTER INSERT ON loaves WHEN CASE WHEN new.qty > 0 THEN 1 ELSE 0 END " +
				"BEGIN DELETE FROM drafts WHERE id = new.id; END",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves WHEN (CASE WHEN new.qty > 0 THEN 1 ELSE 0 END) " +
				"AND NOT replaying() BEGIN DELETE FROM drafts WHERE id = new.id; END",
		},
		{
			name: "only a full-text index",
			sql: "CREATE TRIGGER t AFTER INSERT ON loaves BEGIN " +
				"INSERT INTO loaves_fts(rowid, name) VALUES (new.id, new.name); END",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves BEGIN " +
				"INSERT INTO loaves_fts(rowid, name) VALUES (new.id, new.name); END",
		},
		{
			name: "full-text index, quoted and schema-qualified",
			sql: `CREATE TRIGGER t AFTER DELETE ON loaves BEGIN ` +
				`INSERT INTO main."loaves_fts"(loaves_fts, rowid, name) VALUES ('delete', old.id, old.name); END`,
			want: `CREATE TRIGGER t AFTER DELETE ON loaves BEGIN ` +
				`INSERT INTO main."loaves_fts"(loaves_fts, rowid, name) VALUES ('delete', old.id, old.name); END`,
		},
		{
			name: "no write: only a RAISE",
			sql:  "CREATE TRIGGER t BEFORE UPDATE ON loaves BEGIN SELECT RAISE(ABORT, 'never edited'); END",
			want: "CREATE TRIGGER t BEFORE UPDATE ON loaves BEGIN SELECT RAISE(ABORT, 'never edited'); END",
		},
		{
			name: "WHEN already calls replaying()",
			sql:  "CREATE TRIGGER t AFTER DELETE ON loaves WHEN NOT replaying() BEGIN DELETE FROM shelf; END",
			want: "CREATE TRIGGER t AFTER DELETE ON loaves WHEN NOT replaying() BEGIN DELETE FROM shelf; END",
		},
		{
			name: "conflict clauses, comments and a string holding END and BEGIN",
			sql: "CREATE TRIGGER t AFTER INSERT ON loaves -- BEGIN here is a comment\nBEGIN\n" +
				"  /* END */ INSERT OR REPLACE INTO notes (body) VALUES ('BEGIN; END');\n" +
				"  UPDATE OR IGNORE [shelf] SET n = 1;\nEND",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves -- BEGIN here is a comment\nWHEN NOT replaying() BEGIN\n" +
				"  /* END */ INSERT OR REPLACE INTO notes (body) VALUES ('BEGIN; END');\n" +
				"  UPDATE OR IGNORE [shelf] SET n = 1;\nEND",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := GuardTrigger(tc.sql, isVirtual)
			if err != nil {
				t.Fatalf("GuardTrigger: %v", err)
			}
			if got != tc.want {
				t.Errorf("GuardTrigger =\n%s\nwant\n%s", got, tc.want)
			}
		})
	}
}

// TestGuardTrigger_RefusesMixedWrites checks that a trigger writing both a regular table and a full-text index is
// refused with ErrMixedTrigger, which is also an ErrUnsupportedStatement.
func TestGuardTrigger_RefusesMixedWrites(t *testing.T) {
	isVirtual := func(name string) bool { return name == "loaves_fts" }
	_, err := GuardTrigger("CREATE TRIGGER t AFTER INSERT ON loaves BEGIN "+
		"INSERT INTO loaves_fts(rowid, name) VALUES (new.id, new.name); "+
		"INSERT INTO loaf_log (note) VALUES (new.name); END", isVirtual)
	if !errors.Is(err, ErrMixedTrigger) || !errors.Is(err, ErrUnsupportedStatement) {
		t.Fatalf("GuardTrigger on a mixed trigger: err = %v, want ErrMixedTrigger", err)
	}
	if !strings.Contains(err.Error(), "trigger of its own") {
		t.Errorf("error = %q, want it to say what to do", err)
	}
}

// TestSpells checks that spells matches a token run against words exactly, in order and ignoring case, and refuses a
// different word, a missing or an extra token.
func TestSpells(t *testing.T) {
	toks := tokenizeSQL("not Replaying ( )")
	tests := []struct {
		words []string
		want  bool
	}{
		{[]string{"NOT", "replaying", "(", ")"}, true},
		{[]string{"NOT", "replaying", "(", "]"}, false},
		{[]string{"NOT", "replaying", "("}, false},
		{[]string{"NOT", "replaying", "(", ")", ")"}, false},
		{nil, false},
	}
	for _, tc := range tests {
		if got := spells(toks, tc.words); got != tc.want {
			t.Errorf("spells(%q) = %v, want %v", tc.words, got, tc.want)
		}
	}
	if !spells(nil, nil) {
		t.Error("spells(no tokens, no words) = false, want true")
	}
}

// TestUnguardTrigger checks that UnguardTrigger removes the guard GuardTrigger adds, the whole WHEN or the guard and
// the parentheses around the original condition, leaves every other trigger as written, and that guarding the result
// again gives back the guarded trigger exactly.
func TestUnguardTrigger(t *testing.T) {
	isVirtual := func(name string) bool { return name == "loaves_fts" }
	tests := []struct {
		name string
		sql  string
		want string
	}{
		{
			name: "guard as the whole WHEN",
			sql:  "CREATE TRIGGER t AFTER DELETE ON loaves WHEN NOT replaying() BEGIN DELETE FROM shelf; END",
			want: "CREATE TRIGGER t AFTER DELETE ON loaves BEGIN DELETE FROM shelf; END",
		},
		{
			name: "guard after the original condition",
			sql: "CREATE TRIGGER t AFTER UPDATE ON loaves WHEN (old.qty IS NOT new.qty OR (new.qty > 0)) " +
				"AND NOT replaying() BEGIN INSERT INTO log (n) VALUES (new.qty); END",
			want: "CREATE TRIGGER t AFTER UPDATE ON loaves WHEN old.qty IS NOT new.qty OR (new.qty > 0) " +
				"BEGIN INSERT INTO log (n) VALUES (new.qty); END",
		},
		{
			name: "no WHEN",
			sql:  "CREATE TRIGGER t AFTER INSERT ON loaves BEGIN INSERT INTO loaves_fts(rowid) VALUES (new.id); END",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves BEGIN INSERT INTO loaves_fts(rowid) VALUES (new.id); END",
		},
		{
			name: "a WHEN without the guard",
			sql:  "CREATE TRIGGER t AFTER INSERT ON loaves WHEN new.qty > 0 BEGIN DELETE FROM shelf; END",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves WHEN new.qty > 0 BEGIN DELETE FROM shelf; END",
		},
		{
			name: "guard combined another way",
			sql: "CREATE TRIGGER t AFTER INSERT ON loaves WHEN NOT replaying() AND new.qty > 0 " +
				"BEGIN DELETE FROM s; END",
			want: "CREATE TRIGGER t AFTER INSERT ON loaves WHEN NOT replaying() AND new.qty > 0 " +
				"BEGIN DELETE FROM s; END",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := UnguardTrigger(tc.sql)
			if got != tc.want {
				t.Fatalf("UnguardTrigger =\n%s\nwant\n%s", got, tc.want)
			}
			guarded, err := GuardTrigger(tc.sql, isVirtual)
			if err != nil {
				t.Fatalf("GuardTrigger(original): %v", err)
			}
			again, err := GuardTrigger(got, isVirtual)
			if err != nil {
				t.Fatalf("GuardTrigger(unguarded): %v", err)
			}
			if again != guarded {
				t.Errorf("guarding the unguarded trigger =\n%s\nwant the guarded original\n%s", again, guarded)
			}
		})
	}
}
