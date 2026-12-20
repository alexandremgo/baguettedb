//go:build integration

package integrationtest

import (
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// newKanban creates, in a fresh data directory, a bdb from the kanban starter holding two open tasks, and returns the
// data directory.
func newKanban(t *testing.T) string {
	t.Helper()
	clearDataDirEnv(t)
	dataDir := filepath.Join(t.TempDir(), ".baguettedb")
	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "bdbs", "create", "--starter", "kanban")
	if code != exitOK {
		t.Fatalf("bdbs create --starter kanban = %d %q, stderr %q", code, stdout, stderr)
	}
	code, stdout, stderr = runCLI(t, "bdb", "--data-dir", dataDir,
		"sql", "data", "Kanban", "INSERT INTO tasks (name, position) VALUES ('Write tests', 1), ('Ship it', 2)")
	if code != exitOK {
		t.Fatalf("inserting tasks = %d %q, stderr %q", code, stdout, stderr)
	}
	return dataDir
}

// TestRun_Formulas_List checks that formulas list prints every formula of a bdb with its kind, label and description,
// that the bare formulas command prints the same, and that --json lists them all.
func TestRun_Formulas_List(t *testing.T) {
	dataDir := newKanban(t)

	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "list", "Kanban")
	lines := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n")
	if code != exitOK || !strings.HasPrefix(lines[0], "NAME") ||
		!hasRowPrefix(lines, []string{"task-board", "view", "Board"}) ||
		!hasRowPrefix(lines, []string{"add-task", "action", "Add", "task"}) {
		t.Fatalf("formulas list = %d %q, stderr %q; want the board view and the add-task action", code, stdout, stderr)
	}
	if _, bare, _ := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "Kanban"); bare != stdout {
		t.Errorf("bare formulas = %q, want the formulas list output", bare)
	}

	code, stdout, stderr = runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "Kanban", "--json")
	var formulas []struct {
		Name string `json:"name"`
		Kind string `json:"kind"`
	}
	if err := json.Unmarshal([]byte(stdout), &formulas); code != exitOK || err != nil || len(formulas) != len(lines)-1 {
		t.Errorf("formulas --json = %d %q (%v), stderr %q; want the %d formulas of the table", code, stdout, err,
			stderr, len(lines)-1)
	}
}

// TestRun_Formulas_Show checks that formulas show prints a formula's kind and verb, its ID, its parameters with how
// --param gives each one, and its SQL; that --json carries the same ID and parameters; and that an unknown formula
// points at the list.
func TestRun_Formulas_Show(t *testing.T) {
	dataDir := newKanban(t)
	id := formulaID(t, dataDir, "Kanban", "move-task")

	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "show", "Kanban", "move-task")
	lines := strings.Split(stdout, "\n")
	if code != exitOK || lines[0] != "move-task  (action, updates)" || lines[1] != "Label:        Move task" ||
		!hasRow(lines, strings.Fields("rowid integer yes a row's rowid")) ||
		!hasRow(lines, strings.Fields("status text yes one of: todo, doing, done")) ||
		!hasRow(lines, strings.Fields("ordered_rowids integer no JSON array of rowids, in their new order")) ||
		!strings.Contains(stdout, "\nSQL\nUPDATE tasks SET status = :status") {
		t.Fatalf("formulas show = %d %q, stderr %q; want the heading, the three parameters and the SQL", code, stdout,
			stderr)
	}
	if !slices.Contains(lines, "ID:           "+id) {
		t.Errorf("formulas show = %q, want the line ID: %s", stdout, id)
	}

	code, stdout, stderr = runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "show", "Kanban", "move-task", "--json")
	var f struct {
		ID     string `json:"id"`
		Kind   string `json:"kind"`
		Verb   string `json:"verb"`
		SQL    string `json:"sql"`
		Params []struct {
			Name     string `json:"name"`
			Source   string `json:"source"`
			Required bool   `json:"required"`
			Options  []struct {
				Value string `json:"value"`
				Label string `json:"label"`
			} `json:"options"`
		} `json:"params"`
	}
	if err := json.Unmarshal([]byte(stdout), &f); code != exitOK || err != nil || f.ID != id || f.Kind != "action" ||
		f.Verb != "update" || f.SQL == "" || len(f.Params) != 3 || f.Params[0].Source != "selection-single" ||
		!f.Params[1].Required || len(f.Params[1].Options) != 3 || f.Params[1].Options[1].Label != "In progress" ||
		f.Params[2].Required {
		t.Errorf("formulas show --json = %d %q (%v), stderr %q; want the action with its three parameters", code,
			stdout, err, stderr)
	}

	code, _, stderr = runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "show", "Kanban", "board")
	want := `in Kanban: no formula named "board"; ` + "`bdb formulas Kanban`"
	if code != exitFailure || !strings.Contains(stderr, want) {
		t.Errorf("an unknown formula = %d, stderr %q; want a pointer to the list", code, stderr)
	}
}

// TestRun_Formulas_Show_Display checks that formulas show prints a view's display config and the view an attached
// formula hangs off, in both outputs, and that the display --json prints goes back through formulas update as is,
// with one part changed.
func TestRun_Formulas_Show_Display(t *testing.T) {
	dataDir := newKanban(t)
	boardID := formulaID(t, dataDir, "Kanban", "task-board")
	moveID := formulaID(t, dataDir, "Kanban", "move-task")
	type slots struct {
		Move       string   `json:"move"`
		RowActions []string `json:"row_actions"`
	}
	type display struct {
		Mode  string `json:"mode"`
		Slots *slots `json:"slots"`
	}
	show := func(formula string) (detail struct {
		AttachedToFormulaID string          `json:"attached_to_formula_id"`
		DisplayOrder        *int            `json:"display_order"`
		Display             json.RawMessage `json:"display"`
	}) {
		t.Helper()
		code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "show", "Kanban", formula, "--json")
		if err := json.Unmarshal([]byte(stdout), &detail); code != exitOK || err != nil {
			t.Fatalf("formulas show %s --json = %d %q (%v), stderr %q", formula, code, stdout, err, stderr)
		}
		return detail
	}

	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "show", "Kanban", "task-board")
	if code != exitOK || !strings.Contains(stdout, "\nDISPLAY\n{\n  \"mode\": \"board\",") ||
		!strings.Contains(stdout, `"move": "`+moveID+`"`) || strings.Contains(stdout, "Attached to:") {
		t.Errorf("formulas show task-board = %d %q, stderr %q; want the board's display with its move slot, and no "+
			"attachment", code, stdout, stderr)
	}

	board := show("task-board")
	var got display
	if err := json.Unmarshal(board.Display, &got); err != nil || got.Mode != "board" || got.Slots == nil ||
		got.Slots.Move != moveID || len(got.Slots.RowActions) != 1 || board.AttachedToFormulaID != "" ||
		board.DisplayOrder == nil {
		t.Fatalf("formulas show task-board --json = %+v (%v); want the board mode, the move slot's ID, one row "+
			"action, a display order and no attachment", board, err)
	}

	var edited map[string]any
	if err := json.Unmarshal(board.Display, &edited); err != nil {
		t.Fatal(err)
	}
	delete(edited["slots"].(map[string]any), "row_actions")
	spec, err := json.Marshal(map[string]any{"display": edited})
	if err != nil {
		t.Fatal(err)
	}
	code, _, stderr = runCLIWithStdin(t, string(spec), "bdb", "--data-dir", dataDir, "formulas", "update", "Kanban",
		"task-board", "--file", "-")
	if code != exitOK {
		t.Fatalf("updating the board with the display show printed, row actions removed = %d, stderr %q", code, stderr)
	}
	var after display
	if err := json.Unmarshal(show("task-board").Display, &after); err != nil || after.Mode != "board" ||
		after.Slots == nil || after.Slots.Move != moveID || len(after.Slots.RowActions) != 0 {
		t.Errorf("the board's display after the update = %+v (%v); want the same board without row actions", after,
			err)
	}

	code, stdout, stderr = runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "show", "Kanban", "move-task")
	if code != exitOK || !slices.Contains(strings.Split(stdout, "\n"), "Attached to:  "+boardID) ||
		strings.Contains(stdout, "DISPLAY") {
		t.Errorf("formulas show move-task = %d %q, stderr %q; want the line Attached to: %s and no display", code,
			stdout, stderr, boardID)
	}
	if move := show("move-task"); move.AttachedToFormulaID != boardID || move.Display != nil {
		t.Errorf("formulas show move-task --json = %+v; want attached_to_formula_id %s and no display", move, boardID)
	}
}

// formulaID returns the ID of the formula named name in the bdb bdb of the data directory dataDir, as formulas list
// --json prints it.
func formulaID(t *testing.T, dataDir, bdb, name string) string {
	t.Helper()
	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "list", bdb, "--json")
	var formulas []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if err := json.Unmarshal([]byte(stdout), &formulas); code != exitOK || err != nil {
		t.Fatalf("formulas list --json = %d %q (%v), stderr %q", code, stdout, err, stderr)
	}
	for _, f := range formulas {
		if f.Name == name && f.ID != "" {
			return f.ID
		}
	}
	t.Fatalf("formulas list --json = %q, want a formula named %q with an ID", stdout, name)
	return ""
}

// TestRun_Formulas_RunView checks that formulas run-view prints a view's rows as a table with the count on stderr, and
// as a JSON array under --json, and that an unknown formula points at the list.
func TestRun_Formulas_RunView(t *testing.T) {
	dataDir := newKanban(t)

	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "run-view", "kanban", "task-board")
	if code != exitOK || !strings.Contains(stdout, "Write tests") || !strings.Contains(stdout, "Ship it") ||
		stderr != "(2 rows)\n" {
		t.Errorf("formulas run-view task-board = %d %q, stderr %q; want both tasks and the count", code, stdout, stderr)
	}

	code, stdout, stderr = runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "run-view", "Kanban", "task-board",
		"--json")
	var rows []map[string]any
	if err := json.Unmarshal([]byte(stdout), &rows); code != exitOK || err != nil || len(rows) != 2 ||
		rows[0]["name"] != "Write tests" || rows[0]["status"] != "todo" {
		t.Errorf("formulas run-view --json = %d %q (%v), stderr %q; want both tasks as objects", code, stdout, err,
			stderr)
	}

	code, _, stderr = runCLI(t, "bdb", "--data-dir", dataDir, "formulas", "run-view", "Kanban", "board")
	want := `in Kanban: no formula named "board"; ` + "`bdb formulas Kanban`"
	if code != exitFailure || !strings.Contains(stderr, want) {
		t.Errorf("an unknown formula = %d, stderr %q; want a pointer to the list", code, stderr)
	}
}

// TestRun_Formulas_RunActionWithParams checks formula runs with --param: an action with typed values prints its count
// and batch (and its change under --json), a view filters by a parameter, and a value the parameter refuses, a missing
// or unknown parameter (listing the declared ones), a malformed --param and a parameter given twice are usage errors
// naming the --param, a refused value pointing at formulas show.
func TestRun_Formulas_RunActionWithParams(t *testing.T) {
	dataDir := newKanban(t)
	run := func(command string, args ...string) (int, string, string) {
		t.Helper()
		return runCLI(t, append([]string{"bdb", "--data-dir", dataDir, "formulas", command}, args...)...)
	}

	code, stdout, stderr := run("run-action", "Kanban", "add-task", "--param", "name=Review the PR", "--param",
		"due=2026-12-31")
	if code != exitOK || !batchInOutput.MatchString(stdout) || !strings.HasPrefix(stdout, "1 row changed") {
		t.Fatalf("add-task = %d %q, stderr %q; want one row changed and its batch", code, stdout, stderr)
	}
	code, stdout, stderr = run("run-view", "Kanban", "task-board", "--param", "search=Review", "--json")
	var board []map[string]any
	if err := json.Unmarshal([]byte(stdout), &board); code != exitOK || err != nil || len(board) != 1 ||
		board[0]["name"] != "Review the PR" || board[0]["due"] != "2026-12-31" {
		t.Errorf("task-board search=Review = %d %q (%v), stderr %q; want the new task alone", code, stdout, err, stderr)
	}

	code, stdout, stderr = run("run-action", "Kanban", "wontdo-task", "--param", "rowid=1", "--json")
	var change struct {
		AffectedRowCount int64  `json:"affected_row_count"`
		BatchID          string `json:"batch_id"`
	}
	if err := json.Unmarshal([]byte(stdout), &change); code != exitOK || err != nil || change.AffectedRowCount != 1 ||
		change.BatchID == "" {
		t.Errorf("wontdo-task --json = %d %q (%v), stderr %q; want one row changed in a batch", code, stdout, err,
			stderr)
	}

	for _, tt := range []struct {
		args   []string
		code   int
		stderr string
	}{
		{[]string{"wontdo-task", "--param", "rowid=abc"}, exitUsage, `Error: --param rowid expects an integer, got ` +
			"\"abc\"\nRun `bdb formulas show Kanban wontdo-task` for its parameters.\n"},
		{[]string{"add-task", "--param", "name=x", "--param", "due=31/12"}, exitUsage,
			`Error: --param due expects a YYYY-MM-DD date, got "31/12"`},
		{[]string{"move-task", "--param", "rowid=1", "--param", "status=later"}, exitUsage,
			`Error: --param status must be one of "todo", "doing", "done", got "later"`},
		{[]string{"wontdo-task"}, exitUsage, "Error: --param rowid needs a value"},
		{[]string{"add-task", "--param", "name=x", "--param", "nope=1"}, exitUsage,
			"Error: --param nope is unknown: the formula takes name, description, due, priority\n"},
		{[]string{"add-task", "--param", "=x"}, exitUsage, `invalid argument "=x" for "--param" flag`},
		{[]string{"add-task", "--param", "name=A", "--param", "name=B"}, exitUsage,
			`invalid argument "name=B" for "--param" flag: "name" given twice`},
	} {
		code, _, stderr := run("run-action", append([]string{"Kanban"}, tt.args...)...)
		if code != tt.code || !strings.Contains(stderr, tt.stderr) {
			t.Errorf("formulas run-action %v = %d, stderr %q; want %d and %q", tt.args, code, stderr, tt.code,
				tt.stderr)
		}
	}
}

// TestRun_Formulas_RunRefusesOtherKind checks that run-view refuses an action and run-action refuses a view, with the
// parameters given either way, that each names the command to use, and that the refused action changes nothing.
func TestRun_Formulas_RunRefusesOtherKind(t *testing.T) {
	dataDir := newKanban(t)
	for _, tt := range []struct {
		args []string
		want string
	}{
		{[]string{"run-view", "Kanban", "add-task", "--param", "name=Bake rye"},
			"in Kanban: formula \"add-task\" is an action; run it with `bdb formulas run-action`"},
		{[]string{"run-view", "Kanban", "add-task", "--params", `{"name": "Bake rye"}`},
			"in Kanban: formula \"add-task\" is an action; run it with `bdb formulas run-action`"},
		{[]string{"run-action", "Kanban", "task-board"},
			"in Kanban: formula \"task-board\" is a view; run it with `bdb formulas run-view`"},
	} {
		code, stdout, stderr := runCLI(t, append([]string{"bdb", "--data-dir", dataDir, "formulas"}, tt.args...)...)
		if code != exitFailure || stdout != "" || !strings.Contains(stderr, tt.want) {
			t.Errorf("formulas %v = %d %q, stderr %q; want %q", tt.args, code, stdout, stderr, tt.want)
		}
	}
	_, stdout, _ := runCLI(t, "bdb", "--data-dir", dataDir, "q", "Kanban", "SELECT name FROM tasks")
	if strings.Contains(stdout, "Bake rye") {
		t.Errorf("tasks after the refused action = %q, want nothing added", stdout)
	}
}

// TestRun_Formulas_RunBulkSelection checks that a bulk row selection is given as a JSON array of row IDs.
func TestRun_Formulas_RunBulkSelection(t *testing.T) {
	clearDataDirEnv(t)
	dataDir := filepath.Join(t.TempDir(), ".baguettedb")
	for _, args := range [][]string{
		{"bdbs", "create", "--starter", "notes"},
		{"sql", "data", "Notes", "INSERT INTO notes (body) VALUES ('one'), ('two'), ('three')"},
	} {
		code, stdout, stderr := runCLI(t, append([]string{"bdb", "--data-dir", dataDir}, args...)...)
		if code != exitOK {
			t.Fatalf("%v = %d %q, stderr %q", args, code, stdout, stderr)
		}
	}

	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir,
		"formulas", "run-action", "Notes", "delete-notes", "--param", "rowids=[1,3]")
	if code != exitOK || !strings.HasPrefix(stdout, "2 rows changed") {
		t.Errorf("delete-notes rowids=[1,3] = %d %q, stderr %q; want two rows deleted", code, stdout, stderr)
	}
	_, stdout, _ = runCLI(t, "bdb", "--data-dir", dataDir, "q", "Notes", "SELECT body FROM notes")
	if stdout != "body\ntwo\n" {
		t.Errorf("notes left = %q, want only two", stdout)
	}
}

// TestRun_Formulas_RunGroup checks that a group parameter is given as a JSON array of row objects, stored as the
// formula composes it, and that a value that is not such an array is a usage error naming the --param.
func TestRun_Formulas_RunGroup(t *testing.T) {
	clearDataDirEnv(t)
	dataDir := filepath.Join(t.TempDir(), ".baguettedb")
	code, stdout, stderr := runCLI(t, "bdb", "--data-dir", dataDir, "bdbs", "create", "--starter", "recipes-meal-plan")
	if code != exitOK {
		t.Fatalf("bdbs create --starter recipes-meal-plan = %d %q, stderr %q", code, stdout, stderr)
	}
	run := func(args ...string) (int, string, string) {
		t.Helper()
		return runCLI(t, append([]string{"bdb", "--data-dir", dataDir, "formulas", "run-action",
			"Recipes & meal plan"}, args...)...)
	}

	code, stdout, stderr = run("add-recipe", "--param", "name=Baguette",
		"--param", `tags=[{"tag":"bread"},{"tag":" quick "},{"tag":""}]`)
	if code != exitOK || !strings.HasPrefix(stdout, "1 row changed") {
		t.Fatalf("add-recipe with tags = %d %q, stderr %q; want one row changed", code, stdout, stderr)
	}
	_, stdout, _ = runCLI(t, "bdb", "--data-dir", dataDir, "q", "Recipes & meal plan", "SELECT tags FROM recipes")
	if stdout != "tags\n[\"bread\",\"quick\"]\n" {
		t.Errorf("stored tags = %q, want the two non-blank tags, trimmed", stdout)
	}

	code, _, stderr = run("add-recipe", "--param", "name=Croissant", "--param", "tags=bread")
	const wantErr = `Error: --param tags expects a JSON array of objects, got "bread"`
	if code != exitUsage || !strings.Contains(stderr, wantErr) {
		t.Errorf("add-recipe tags=bread = %d, stderr %q; want a usage error naming --param tags", code, stderr)
	}
}
