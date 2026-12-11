//go:build cgo

package sqlitelocal

import (
	"context"
	"testing"
)

// TestReplaying_ReflectsWithReplaying verifies that replaying() returns 0 on a fresh connection, 1 inside
// WithReplaying, nested scopes included, and 0 again once the outer scope returns.
func TestReplaying_ReflectsWithReplaying(t *testing.T) {
	c, err := Open(tmpDB(t), newKey(t), 0)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer tClose(t, "conn", c)

	read := func(stage string) string {
		t.Helper()
		got, err := queryText(t, c, "SELECT replaying()")
		if err != nil {
			t.Fatalf("%s: replaying(): %v", stage, err)
		}
		return got
	}
	if got := read("before"); got != "0" {
		t.Errorf("replaying() before = %s, want 0", got)
	}
	err = c.WithReplaying(func() error {
		if got := read("inside"); got != "1" {
			t.Errorf("replaying() inside = %s, want 1", got)
		}
		return c.WithReplaying(func() error {
			if got := read("nested"); got != "1" {
				t.Errorf("replaying() nested = %s, want 1", got)
			}
			return nil
		})
	})
	if err != nil {
		t.Fatalf("WithReplaying: %v", err)
	}
	if got := read("after"); got != "0" {
		t.Errorf("replaying() after = %s, want 0", got)
	}
}

// TestReplaying_SkipsTriggerDuringReplay verifies that a trigger declared WHEN NOT replaying() writes on a normal
// statement and stays silent on one run inside WithReplaying, also with trusted_schema off, where a function called
// by a trigger must be innocuous.
func TestReplaying_SkipsTriggerDuringReplay(t *testing.T) {
	c, err := Open(tmpDB(t), newKey(t), 0)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer tClose(t, "conn", c)
	ctx := context.Background()

	for _, sql := range []string{
		"PRAGMA trusted_schema = OFF",
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE TABLE loaf_log (id INTEGER PRIMARY KEY, note TEXT)",
		"CREATE TRIGGER loaves_log AFTER INSERT ON loaves WHEN NOT replaying() BEGIN " +
			"INSERT INTO loaf_log (note) VALUES ('baked ' || new.name); END",
	} {
		// The setup runs as platform code: the authorizer refuses PRAGMA otherwise.
		if err := c.WithInternal(func() error { _, err := c.Exec(ctx, sql); return err }); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}

	if _, err := c.Exec(ctx, "INSERT INTO loaves (name) VALUES ('rye')"); err != nil {
		t.Fatalf("insert: %v", err)
	}
	err = c.WithReplaying(func() error {
		_, err := c.Exec(ctx, "INSERT INTO loaves (name) VALUES ('spelt')")
		return err
	})
	if err != nil {
		t.Fatalf("insert while replaying: %v", err)
	}

	got, err := queryText(t, c, "SELECT group_concat(note, ', ') FROM loaf_log")
	if err != nil {
		t.Fatalf("read log: %v", err)
	}
	if got != "baked rye" {
		t.Errorf("loaf_log = %q, want only the insert made outside the replay", got)
	}
}
