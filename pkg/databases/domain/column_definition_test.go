package domain

import "testing"

// TestColumnDefinition checks that the definition of a column is read whole, whatever the quotes, the commas and the
// comments around it.
func TestColumnDefinition(t *testing.T) {
	const body = `(
		id INTEGER PRIMARY KEY, -- the loaf, not the batch
		"qty" INTEGER NOT NULL DEFAULT 1 CHECK (qty IN (1, 2, 3)),
		[flour] TEXT DEFAULT 'rye, dark' COLLATE NOCASE, /* a comma, here */
		note,
		price REAL CHECK(price > 0),
		doubled INTEGER GENERATED ALWAYS AS (qty * 2) VIRTUAL,
		oven INTEGER REFERENCES ovens(id) ON DELETE SET NULL,
		CHECK (qty < price)
	) STRICT`
	for column, want := range map[string]string{
		"id":      "INTEGER PRIMARY KEY",
		"QTY":     "INTEGER NOT NULL DEFAULT 1 CHECK (qty IN (1, 2, 3))",
		"flour":   "TEXT DEFAULT 'rye, dark' COLLATE NOCASE",
		"note":    "",
		"price":   "REAL CHECK(price > 0)",
		"doubled": "INTEGER GENERATED ALWAYS AS (qty * 2) VIRTUAL",
		"oven":    "INTEGER REFERENCES ovens(id) ON DELETE SET NULL",
	} {
		if got, ok := columnDefinition(body, column); !ok || got != want {
			t.Errorf("definition of %s = %q, %v, want %q", column, got, ok, want)
		}
	}
	for _, missing := range []string{"crust", ""} {
		if got, ok := columnDefinition(body, missing); ok {
			t.Errorf("definition of %q = %q, want none", missing, got)
		}
	}
	for _, broken := range []string{"", "(", "('", "(a /*", "[", "(a TEXT"} {
		if _, ok := columnDefinition(broken, "b"); ok {
			t.Errorf("found a column b in %q", broken)
		}
	}
}
