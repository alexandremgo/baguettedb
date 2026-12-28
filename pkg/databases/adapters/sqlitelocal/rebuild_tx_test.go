package sqlitelocal

import (
	"context"
	"errors"
	"testing"

	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
	"github.com/alexandremgo/baguettedb/pkg/databases/service"
)

// newLinkedTables creates a database of bakeries and their loaves, each loaf deleted with its bakery, and returns the
// client on it with a function running statements that must succeed.
func newLinkedTables(t *testing.T) (*Client, func(stmts ...string)) {
	t.Helper()
	c, resolver := newTestClient(t)
	if err := c.CreateDatabase(context.Background(), "ns1", resolver.key); err != nil {
		t.Fatalf("CreateDatabase: %v", err)
	}
	run := func(stmts ...string) {
		t.Helper()
		for _, sql := range stmts {
			if _, err := c.Execute(context.Background(), "ns1", sql, nil); err != nil {
				t.Fatalf("%s: %v", sql, err)
			}
		}
	}
	run("CREATE TABLE bakeries (id INTEGER PRIMARY KEY, name TEXT)",
		"CREATE TABLE loaves (id INTEGER PRIMARY KEY, bakery INTEGER REFERENCES bakeries(id) ON DELETE CASCADE)",
		"INSERT INTO bakeries VALUES (1, 'Lyon'), (2, 'Paris')", "INSERT INTO loaves VALUES (1, 1), (2, 1), (3, 2)")
	return c, run
}

// rebuild runs stmts in a WithRebuildTx on ns1.
func rebuild(c *Client, stmts ...string) error {
	return c.WithRebuildTx(context.Background(), "ns1", func(ctx context.Context, tx service.Tx) error {
		for _, sql := range stmts {
			if _, err := tx.Exec(ctx, sql, nil); err != nil {
				return err
			}
		}
		return nil
	})
}

// wantCount fails the test unless sql, a count on ns1, gives want.
func wantCount(t *testing.T, c *Client, sql string, want int64) {
	t.Helper()
	res, err := c.Execute(context.Background(), "ns1", sql, nil)
	if err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	if got := res.Rows[0][0].Value; got != want {
		t.Errorf("%s = %v, want %d", sql, got, want)
	}
}

// remakeBakeries drops the bakeries and makes them again with the same rows.
var remakeBakeries = []string{
	"CREATE TABLE copy (id INTEGER PRIMARY KEY, name TEXT)", "INSERT INTO copy SELECT id, name FROM bakeries",
	"DROP TABLE bakeries", "ALTER TABLE copy RENAME TO bakeries",
}

// TestClient_WithRebuildTx_KeepsLinkedRows checks that a table can be dropped and made again without its ON DELETE
// action reaching the rows that reference it, and that foreign keys are enforced again after, whether the transaction
// was committed or rolled back.
func TestClient_WithRebuildTx_KeepsLinkedRows(t *testing.T) {
	c, run := newLinkedTables(t)
	if err := rebuild(c, remakeBakeries...); err != nil {
		t.Fatalf("WithRebuildTx: %v", err)
	}
	wantCount(t, c, "SELECT count(*) FROM loaves", 3)
	if err := rebuild(c, "DROP TABLE bakeries", "not a statement"); err == nil {
		t.Fatal("WithRebuildTx with a failing statement succeeded, want its error")
	}
	run("DELETE FROM bakeries WHERE id = 1")
	wantCount(t, c, "SELECT count(*) FROM loaves", 1)
	if _, err := c.Execute(context.Background(), "ns1", "INSERT INTO loaves VALUES (9, 9)", nil); err == nil {
		t.Error("a loaf of a missing bakery was accepted, want foreign keys enforced after a rebuild")
	}
}

// TestClient_WithRebuildTx_RefusesABrokenReference checks that a rebuild that loses a row others reference is rolled
// back, with an error saying so.
func TestClient_WithRebuildTx_RefusesABrokenReference(t *testing.T) {
	c, _ := newLinkedTables(t)
	err := rebuild(c, "DELETE FROM bakeries WHERE id = 2")
	if !errors.Is(err, domain.ErrBrokenReference) {
		t.Errorf("WithRebuildTx leaving a loaf without its bakery = %v, want ErrBrokenReference", err)
	}
	wantCount(t, c, "SELECT count(*) FROM bakeries", 2)
}

// TestClient_WithRebuildTx_AcceptsAnOlderBrokenReference checks that a reference already broken before, as an imported
// file can hold, doesn't prevent a rebuild that breaks none.
func TestClient_WithRebuildTx_AcceptsAnOlderBrokenReference(t *testing.T) {
	c, _ := newLinkedTables(t)
	err := c.cache.Use(context.Background(), "ns1", func(conn *Conn) error {
		if err := setForeignKeys(context.Background(), conn, false); err != nil {
			return err
		}
		if _, err := conn.Exec(context.Background(), "INSERT INTO loaves VALUES (9, 9)"); err != nil {
			return err
		}
		return setForeignKeys(context.Background(), conn, true)
	})
	if err != nil {
		t.Fatalf("breaking a reference: %v", err)
	}
	if err := rebuild(c, remakeBakeries...); err != nil {
		t.Errorf("WithRebuildTx with a reference broken before = %v, want it accepted", err)
	}
	wantCount(t, c, "SELECT count(*) FROM loaves", 4)
}

// TestClient_WithRebuildTx_ResetsLegacyAlterTable checks that a rebuild that fails while legacy_alter_table is on
// leaves it off on the connection, so later ALTER TABLE statements still check the views.
func TestClient_WithRebuildTx_ResetsLegacyAlterTable(t *testing.T) {
	c, run := newLinkedTables(t)
	run("CREATE VIEW names AS SELECT name FROM bakeries")
	if err := rebuild(c, "PRAGMA legacy_alter_table = ON", "not a statement"); err == nil {
		t.Fatal("WithRebuildTx with a failing statement succeeded, want its error")
	}
	if _, err := c.Execute(context.Background(), "ns1", "ALTER TABLE bakeries DROP COLUMN name", nil); err == nil {
		t.Error("dropping a column a view reads succeeded, want it refused after the failed rebuild")
	}
}
