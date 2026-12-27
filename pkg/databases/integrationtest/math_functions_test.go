//go:build integration

package integrationtest

import (
	"math"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// closeTo reports whether got, a cell of a query's answer, is a number equal to want up to rounding.
func closeTo(got any, want float64) bool {
	f, ok := got.(float64)
	return ok && math.Abs(f-want) < 1e-9
}

// TestMCP_Math_ExactResults checks SQLite's math functions on inputs with an exact answer, and that an input outside a
// function's domain gives NULL rather than an error.
func TestMCP_Math_ExactResults(t *testing.T) {
	truncateAll(t)
	bdbID := uuid.New().String()
	c := setupMCPClient(t, uuid.New().String())

	tests := []struct {
		sql  string
		want any
	}{
		{"SELECT ceil(1.2)", float64(2)},
		{"SELECT floor(-1.2)", float64(-2)},
		{"SELECT trunc(-1.8)", float64(-1)},
		{"SELECT mod(7.5, 2)", 1.5},
		{"SELECT sqrt(9)", float64(3)},
		{"SELECT pow(2, 10)", float64(1024)},
		{"SELECT exp(0)", float64(1)},
		{"SELECT ln(1)", float64(0)},
		{"SELECT cos(0)", float64(1)},
		{"SELECT atan2(0, 1)", float64(0)},
		{"SELECT sqrt(-1)", nil},
		{"SELECT ln(0)", nil},
		{"SELECT acos(2)", nil},
		{"SELECT sqrt(NULL)", nil},
		{"SELECT sqrt('rye')", nil},
	}
	for _, tt := range tests {
		t.Run(tt.sql, func(t *testing.T) {
			if got := queryCell(t, c, bdbID, tt.sql); got != tt.want {
				t.Errorf("%s = %v (%T), want %v", tt.sql, got, got, tt.want)
			}
		})
	}
}

// TestMCP_Math_RoundedResults checks math whose answer is rounded, so its last digits may change with the platform's
// math library: the base of each logarithm, angles in radians, and formulas people write with these functions.
func TestMCP_Math_RoundedResults(t *testing.T) {
	truncateAll(t)
	bdbID := uuid.New().String()
	c := setupMCPClient(t, uuid.New().String())

	tests := []struct {
		name string
		sql  string
		want float64
	}{
		{"log is base 10", "SELECT log(1000)", 3},
		{"log with a base", "SELECT log(3, 81)", 4},
		{"log2", "SELECT log2(10)", 3.321928094887},
		{"ln", "SELECT ln(10)", 2.302585092994},
		{"sin takes radians", "SELECT sin(radians(30))", 0.5},
		{"degrees", "SELECT degrees(pi())", 180},
		{"compound interest", "SELECT 1000 * pow(1.02, 12)", 1268.241794562545},
		{"exponential decay", "SELECT exp(-3 / 7.0)", 0.651439057531},
		{
			"distance in km between two bakeries, in Paris and Lyon",
			"WITH p(lat1, lon1, lat2, lon2) AS (SELECT radians(48.8566), radians(2.3522), radians(45.7640), " +
				"radians(4.8357)) SELECT 2 * 6371 * asin(sqrt(pow(sin((lat2 - lat1) / 2), 2) + " +
				"cos(lat1) * cos(lat2) * pow(sin((lon2 - lon1) / 2), 2))) FROM p",
			391.498931674257,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := queryCell(t, c, bdbID, tt.sql); !closeTo(got, tt.want) {
				t.Errorf("%s = %v (%T), want about %v", tt.sql, got, got, tt.want)
			}
		})
	}
}

// TestMCP_Math_InSchema checks that a CHECK constraint, a generated column, an index, a trigger and a view can call a
// math function, and that undoing and redoing a write keeps what they computed.
func TestMCP_Math_InSchema(t *testing.T) {
	truncateAll(t)
	bdbID := uuid.New().String()
	c := setupMCPClient(t, uuid.New().String())

	// run calls a tool that must succeed.
	run := func(tool, sql string) {
		t.Helper()
		if r := callTool(t, c, tool, map[string]any{"bdb_id": bdbID, "sql": sql}); r.IsError {
			t.Fatalf("%s %q: %v", tool, sql, r.Content)
		}
	}
	run("execute_schema", "CREATE TABLE trays (id INTEGER PRIMARY KEY, area REAL CHECK (floor(area) = area), "+
		"side REAL GENERATED ALWAYS AS (sqrt(area)) STORED)")
	run("execute_schema", "CREATE TABLE tray_log (tray_id INTEGER, side REAL)")
	run("execute_schema", "CREATE INDEX trays_by_side ON trays (sqrt(area))")
	run("execute_schema", "CREATE TRIGGER trays_added AFTER INSERT ON trays BEGIN "+
		"INSERT INTO tray_log VALUES (new.id, sqrt(new.area)); END")
	run("execute_schema", "CREATE VIEW tray_sides AS SELECT id, sqrt(area) AS side FROM trays")

	run("execute_data", "INSERT INTO trays (id, area) VALUES (1, 900)")
	r := callTool(t, c, "execute_data", map[string]any{
		"bdb_id": bdbID, "sql": "INSERT INTO trays (id, area) VALUES (2, 900.5)",
	})
	if !r.IsError {
		t.Error("inserting an area the CHECK constraint refuses succeeded, want an error")
	}

	// wantSides fails the test unless the generated column, the trigger's log and the view each hold want sides of 30.
	wantSides := func(step string, want float64) {
		t.Helper()
		for _, source := range []string{"trays", "tray_log", "tray_sides"} {
			if got := queryCell(t, c, bdbID, "SELECT count(*) FROM "+source+" WHERE side = 30"); got != want {
				t.Errorf("sides of 30 in %s after the %s = %v, want %v", source, step, got, want)
			}
		}
	}
	wantSides("insert", 1)
	for _, step := range []struct {
		tool string
		want float64
	}{{"undo_last_change", 0}, {"redo_last_change", 1}} {
		if r := callTool(t, c, step.tool, map[string]any{"bdb_id": bdbID}); r.IsError {
			t.Fatalf("%s: %v", step.tool, r.Content)
		}
		wantSides(step.tool, step.want)
	}

	result := callTool(t, c, "execute_query", map[string]any{
		"bdb_id": bdbID, "sql": "EXPLAIN QUERY PLAN SELECT id FROM trays WHERE sqrt(area) = 30",
	})
	if result.IsError {
		t.Fatalf("EXPLAIN QUERY PLAN: %v", result.Content)
	}
	if plan := toolResultText(result); !strings.Contains(plan, "trays_by_side") {
		t.Errorf("query plan does not use the index on sqrt(area): %s", plan)
	}
}
