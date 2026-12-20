package cli

import (
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"github.com/alexandremgo/baguettedb/pkg/cli/domain"
	"github.com/alexandremgo/baguettedb/pkg/common/apptypes"
)

// newFormulasCmd builds the formulas command group, whose commands list, show, run, create, update and delete a bdb's
// formulas; bare, it lists them.
func newFormulasCmd(flags *globalFlags, open localOpener) *cobra.Command {
	return newListGroup("formulas", "List, show, run, create, update and delete a bdb's formulas",
		newFormulasListCmd(flags, open), newFormulasShowCmd(flags, open),
		newFormulasRunViewCmd(flags, open), newFormulasRunActionCmd(flags, open),
		newFormulasCreateCmd(flags, open), newFormulasUpdateCmd(flags, open), newFormulasDeleteCmd(flags, open))
}

// newFormulasListCmd builds the formulas list command, which prints a bdb's formulas, hidden ones included.
func newFormulasListCmd(flags *globalFlags, open localOpener) *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "list <bdb>",
		Short: "List a bdb's formulas",
		Long: "list prints a bdb's formulas: each one's name, kind (a view reads, run it with formulas " +
			"run-view; an action writes, run it with formulas run-action), label and description, hidden ones " +
			"included, and, to the bdb's owner and editors, the Data API keys apps run it with. " + bdbArgHelp,
		Args: usageArgs(argsByUsage),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runLocal(cmd, flags, open, func(l *local) error {
				b, formulas, err := l.formulas.List(cmd.Context(), args[0])
				if err != nil {
					return err
				}
				var keysByFormula map[string][]domain.DataAPIKey
				if len(formulas) > 0 {
					keysByFormula = dataAPIKeys(cmd, l, b)
				}
				if asJSON {
					return writeJSON(cmd.OutOrStdout(), toFormulaListJSON(formulas, keysByFormula))
				}
				if len(formulas) == 0 {
					cmd.PrintErrf("No formulas in %s.\n", b.Name)
					return nil
				}
				return writeFormulaList(cmd.OutOrStdout(), formulas, keysByFormula)
			})
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "print the formulas as JSON")
	return cmd
}

// writeFormulaList writes formulas to w as a table of their names, kinds (hidden ones marked), labels and descriptions,
// with a KEYS column naming each one's Data API keys from keysByFormula when any formula has some.
func writeFormulaList(w io.Writer, formulas []apptypes.Formula, keysByFormula map[string][]domain.DataAPIKey) error {
	withKeys := false
	for _, f := range formulas {
		withKeys = withKeys || len(keysByFormula[f.ID]) > 0
	}
	rows := make([][]string, len(formulas))
	for i, f := range formulas {
		kind := f.Kind
		if f.Hidden {
			kind += ", hidden"
		}
		rows[i] = []string{f.Name, kind, f.Label}
		if withKeys {
			rows[i] = append(rows[i], dataAPIKeyNames(keysByFormula[f.ID]))
		}
		rows[i] = append(rows[i], f.Description)
	}
	if withKeys {
		return writeTable(w, []string{"NAME", "KIND", "LABEL", "KEYS", "DESCRIPTION"}, rows)
	}
	return writeTable(w, []string{"NAME", "KIND", "LABEL", "DESCRIPTION"}, rows)
}

// dataAPIKeys returns the Data API keys apps run the bdb b's formulas with, by formula ID, as the account may see them.
// Keys that can't be looked up are none, after a warning on stderr: the command still answers, and the warning tells
// that no key shown doesn't mean a formula is on none.
func dataAPIKeys(cmd *cobra.Command, l *local, b domain.Bdb) map[string][]domain.DataAPIKey {
	keysByFormula, err := l.formulas.DataAPIKeys(cmd.Context(), b)
	if err != nil {
		cmd.PrintErrf("Couldn't look up the Data API keys apps run the formulas with: %v\n", err)
		return nil
	}
	return keysByFormula
}

// dataAPIKeyNames lists the names of keys, separated by commas.
func dataAPIKeyNames(keys []domain.DataAPIKey) string {
	names := make([]string, len(keys))
	for i, key := range keys {
		names[i] = key.Name
	}
	return strings.Join(names, ", ")
}

// quotedDataAPIKeyNames lists the names of keys, quoted and separated by commas.
func quotedDataAPIKeyNames(keys []domain.DataAPIKey) string {
	names := make([]string, len(keys))
	for i, key := range keys {
		names[i] = strconv.Quote(key.Name)
	}
	return strings.Join(names, ", ")
}

// newFormulasShowCmd builds the formulas show command, which prints one of a bdb's formulas: what it is, its ID, the
// view it is attached to, the parameters a run takes, its SQL, and a view's display config.
func newFormulasShowCmd(flags *globalFlags, open localOpener) *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "show <bdb> <formula>",
		Short: "Show a formula of a bdb and its parameters",
		Long: "show prints a formula of a bdb, by name: its kind, label, description and ID, the view it is attached " +
			"to, each parameter a run takes (its type, whether it is required, its default and the values it " +
			"accepts), its SQL, a view's display config as the JSON formulas update takes, and, to the bdb's owner " +
			"and editors, the Data API keys apps run it with. " + bdbArgHelp,
		Args: usageArgs(argsByUsage),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runLocal(cmd, flags, open, func(l *local) error {
				b, f, err := l.formulas.Show(cmd.Context(), args[0], args[1])
				if err != nil {
					return formulaError(cmd, b, args[1], err)
				}
				f.DataAPIKeys = dataAPIKeys(cmd, l, b)[f.ID]
				if asJSON {
					return writeJSON(cmd.OutOrStdout(), toFormulaDetailJSON(f))
				}
				return printFormula(cmd.OutOrStdout(), f)
			})
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "print the formula as JSON")
	return cmd
}

// formulaError adds to err, when it reports an unknown formula of the bdb b, the command that lists b's formulas, to a
// formula of the other kind, the command that runs it, and to a formula refused for how it is written, the manual that
// explains it; it words a parameter value error as a usage
// error about its --param flag, pointing at the command that shows the formula's parameters.
func formulaError(cmd *cobra.Command, b domain.Bdb, formula string, err error) error {
	if refused, ok := errors.AsType[*domain.ParamValueError](err); ok {
		return usageError{
			err:  fmt.Errorf("--param %s %s", refused.Param, refused.Problem),
			help: formulaShowHint(cmd, b, formula),
		}
	}
	if errors.Is(err, domain.ErrFormulaNotFound) {
		return fmt.Errorf("%w; `%s formulas %s` lists them", err, cmd.Root().Name(), b.Name)
	}
	if refused, ok := errors.AsType[*domain.FormulaKindError](err); ok {
		return fmt.Errorf("%w; run it with `%s formulas run-%s`", err, cmd.Root().Name(), refused.Kind)
	}
	if _, ok := errors.AsType[*domain.FormulaRefusedError](err); ok {
		return fmt.Errorf("%w; `%s docs formulas` explains how to write one", err, cmd.Root().Name())
	}
	return err
}

// formulaShowHint returns the hint that points at the command showing the parameters of formula in the bdb b.
func formulaShowHint(cmd *cobra.Command, b domain.Bdb, formula string) string {
	show := shellJoin([]string{cmd.Root().Name(), "formulas", "show", b.Name, formula})
	return fmt.Sprintf("Run `%s` for its parameters.", show)
}

// printFormula writes f to w: a heading with its kind, its label, description, ID and the view it is attached to, a
// table of its parameters, its SQL, a view's display config as indented JSON, and the Data API keys apps run it with.
func printFormula(w io.Writer, f domain.FormulaDetail) error {
	var out strings.Builder
	about := formulaKind(f)
	if f.Hidden {
		about += ", hidden"
	}
	fmt.Fprintf(&out, "%s  (%s)\n", f.Name, about)
	if f.Label != "" {
		fmt.Fprintf(&out, "Label:        %s\n", f.Label)
	}
	if f.Description != "" {
		fmt.Fprintf(&out, "Description:  %s\n", f.Description)
	}
	fmt.Fprintf(&out, "ID:           %s\n", f.ID)
	if f.AttachedToFormulaID != "" {
		fmt.Fprintf(&out, "Attached to:  %s\n", f.AttachedToFormulaID)
	}

	if len(f.Params) == 0 {
		out.WriteString("\nNo parameters.\n")
	} else {
		rows := make([][]string, len(f.Params))
		for i, p := range f.Params {
			required := "no"
			if p.Required {
				required = "yes"
			}
			defaults := p.Default
			if len(p.Defaults) > 0 {
				defaults = "[" + strings.Join(p.Defaults, ", ") + "]"
			}
			rows[i] = []string{p.Name, p.Type, required, defaults, paramValues(p)}
		}
		out.WriteString("\nPARAMETERS\n")
		if err := writeTable(&out, []string{"NAME", "TYPE", "REQUIRED", "DEFAULT", "VALUES"}, rows); err != nil {
			return err
		}
	}

	fmt.Fprintf(&out, "\nSQL\n%s\n", strings.TrimSuffix(f.SQL, "\n"))

	if display := toFormulaDisplayJSON(f.Display); display != nil {
		out.WriteString("\nDISPLAY\n")
		if err := writeJSON(&out, display); err != nil {
			return err
		}
	}

	if len(f.DataAPIKeys) > 0 {
		rows := make([][]string, len(f.DataAPIKeys))
		for i, key := range f.DataAPIKeys {
			rows[i] = []string{key.Name, key.ID}
		}
		out.WriteString("\nDATA API KEYS (apps run this formula with them)\n")
		if err := writeTable(&out, []string{"NAME", "ID"}, rows); err != nil {
			return err
		}
	}
	_, err := io.WriteString(w, out.String())
	return err
}

// paramWhenOps maps a parameter condition's comparison to its operator.
var paramWhenOps = map[string]string{"eq": "=", "ne": "!=", "lt": "<", "lte": "<=", "gt": ">", "gte": ">="}

// paramValues describes the values the parameter p accepts and how --param gives them: a row's rowid for a selected
// row, a JSON array for a list, the column a lookup suggests values from, the options it is limited to, and the
// condition under which it applies.
func paramValues(p domain.FormulaParam) string {
	var parts []string
	switch p.Source {
	case domain.ParamSourceSelectionSingle:
		parts = append(parts, "a row's rowid")
	case domain.ParamSourceSelectionBulk:
		parts = append(parts, "JSON array of rowids")
	case domain.ParamSourceReorder:
		parts = append(parts, "JSON array of rowids, in their new order")
	case domain.ParamSourcePagination:
		parts = append(parts, "pagination")
	case domain.ParamSourceWindow:
		parts = append(parts, "a bound of the date range")
	}
	list := ""
	if p.Multiple {
		list = "JSON array of "
	}
	if p.Lookup != nil {
		from := "lookup: " + p.Lookup.Table + "." + p.Lookup.ValueColumn
		if p.Lookup.LabelColumn != "" && p.Lookup.LabelColumn != p.Lookup.ValueColumn {
			from += " (shown as " + p.Lookup.LabelColumn + ")"
		}
		if p.Lookup.AllowNew {
			from += ", or a new value"
		}
		parts = append(parts, list+from)
		list = ""
	}
	if len(p.Options) > 0 {
		values := make([]string, len(p.Options))
		for i, o := range p.Options {
			values[i] = o.Value
		}
		parts = append(parts, list+"one of: "+strings.Join(values, ", "))
		list = ""
	}
	if list != "" {
		parts = append(parts, strings.TrimSuffix(list, " of "))
	}
	if len(p.Fields) > 0 {
		names := make([]string, len(p.Fields))
		for i, field := range p.Fields {
			names[i] = field.Name
		}
		parts = append(parts, "rows of: "+strings.Join(names, ", "))
	}
	if p.When != nil {
		op, ok := paramWhenOps[p.When.Op]
		if !ok {
			op = p.When.Op
		}
		parts = append(parts, "only when "+p.When.Param+" "+op+" "+p.When.Value)
	}
	return strings.Join(parts, "; ")
}

// formulaParamsHelp describes how the commands that run a formula take its parameters.
const formulaParamsHelp = "Each --param sets one of the formula's parameters (formulas show lists them), converted " +
	"to the type it declares; a list (a multi-select, or the rows to act on) is a JSON array, e.g. " +
	"--param 'rowids=[3,5]' (quoted, as shells read [ ] as a pattern). --params gives them all at once as " +
	"one JSON object instead, each value typed as JSON types it, and a group's rows an array of objects; " +
	"--params-file reads that object from a file, or from stdin with -. Give only one of the three."

// newFormulasRunViewCmd builds the formulas run-view command, which runs one of a bdb's views and prints its rows.
func newFormulasRunViewCmd(flags *globalFlags, open localOpener) *cobra.Command {
	cmd := newFormulasRunKindCmd(flags, open, domain.FormulaKindView)
	cmd.Short = "Run a view formula of a bdb"
	cmd.Long = "run-view runs a view formula of a bdb, by name, and prints its rows. It never changes data: an " +
		"action is refused, run it with formulas run-action. " + bdbArgHelp + " " + formulaParamsHelp
	cmd.Example = "  bdb formulas run-view Kanban task-board\n" +
		"  bdb formulas run-view Kanban task-board --param search=bread\n" +
		"  bdb formulas run-view Kanban task-board --params '{\"search\": \"bread\"}' --json"
	return cmd
}

// newFormulasRunActionCmd builds the formulas run-action command, which runs one of a bdb's actions and prints how many
// rows it changed.
func newFormulasRunActionCmd(flags *globalFlags, open localOpener) *cobra.Command {
	cmd := newFormulasRunKindCmd(flags, open, domain.FormulaKindAction)
	cmd.Short = "Run an action formula of a bdb"
	cmd.Long = "run-action runs an action formula of a bdb, by name, and prints how many rows it changed; changes " +
		"undo reverts it. A view is refused, run it with formulas run-view. " + bdbArgHelp + " " + formulaParamsHelp
	cmd.Example = "  bdb formulas run-action Kanban add-task --param name=\"Buy bread\" --param priority=high\n" +
		"  bdb formulas run-action Kanban add-task --params '{\"name\": \"Buy bread\", \"priority\": \"high\"}'\n" +
		"  bdb formulas run-action Kanban reorder-tasks --params-file - <<'EOF'\n" +
		"  {\"ordered_rowids\": [5, 3, 8]}\n" +
		"  EOF"
	return cmd
}

// newFormulasRunKindCmd builds the command that runs the formulas of the kind kind with --param values, and prints a
// view's rows or an action's changes. The caller adds the help texts.
func newFormulasRunKindCmd(flags *globalFlags, open localOpener, kind string) *cobra.Command {
	params := paramFlag{}
	var paramsJSON, paramsFile string
	var asJSON bool
	intent, jsonHelp := domain.IntentQuery, "print the rows as a JSON array"
	if kind == domain.FormulaKindAction {
		intent, jsonHelp = domain.IntentData, "print the result as a JSON object"
	}
	cmd := &cobra.Command{
		Use:  "run-" + kind + " <bdb> <formula> [--param name=value]... [--params <json>] [--params-file <path>]",
		Args: usageArgs(argsByUsage),
		RunE: func(cmd *cobra.Command, args []string) error {
			spec, err := readParamsSpec(cmd, paramsJSON, paramsFile)
			if err != nil {
				return err
			}
			return runLocal(cmd, flags, open, func(l *local) error {
				var b domain.Bdb
				var run domain.FormulaRun
				var err error
				if spec != nil {
					b, run, err = l.formulas.RunJSON(cmd.Context(), args[0], args[1], kind, spec)
				} else {
					b, run, err = l.formulas.Run(cmd.Context(), args[0], args[1], kind, params)
				}
				if refused, ok := errors.AsType[*domain.ParamValueError](err); ok && spec != nil {
					return usageError{
						err:  fmt.Errorf("parameter %q %s", refused.Param, refused.Problem),
						help: formulaShowHint(cmd, b, args[1]),
					}
				}
				if err != nil {
					return formulaError(cmd, b, args[1], err)
				}
				if err := printQueryResult(cmd, run.Result, intent, asJSON); err != nil {
					return err
				}
				switch {
				case !run.HasMore || run.NextCursor == nil:
				case spec != nil:
					cmd.PrintErrf("More rows: add \"cursor\": %d to the parameters\n", *run.NextCursor)
				default:
					cmd.PrintErrf("More rows: add --param cursor=%d\n", *run.NextCursor)
				}
				return nil
			})
		},
	}
	cmd.Flags().Var(params, "param", "a parameter of the formula, repeated for each one")
	cmd.Flags().StringVar(&paramsJSON, "params", "", "every parameter as one JSON object")
	cmd.Flags().StringVar(&paramsFile, "params-file", "",
		"read every parameter as one JSON object from this file, or from stdin with -")
	cmd.Flags().BoolVar(&asJSON, "json", false, jsonHelp)
	return cmd
}

// formulaSpecHelp describes the JSON object formulas create and update read.
const formulaSpecHelp = "The formula is a JSON object read from --file (- reads stdin): name, description and sql, " +
	"and optionally label, params, display, attached_to_formula_id, display_order and hidden, which bdb docs " +
	"formulas explains. A key it does not know is refused, so a misspelled field is not dropped. Formulas are not " +
	"in the bdb's change log: changes undo does not revert this."

// newFormulasCreateCmd builds the formulas create command, which creates a formula in a bdb from a JSON object.
func newFormulasCreateCmd(flags *globalFlags, open localOpener) *cobra.Command {
	var file string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "create <bdb> --file <path>",
		Short: "Create a formula in a bdb",
		Long:  "create creates a formula in a bdb. " + bdbArgHelp + " " + formulaSpecHelp,
		Example: "  bdb formulas create Kanban --file add-task.json\n" +
			"  bdb formulas create Kanban --file - <<'EOF'\n" +
			"  {\"name\": \"open-tasks\", \"description\": \"Tasks not done yet\", " +
			"\"sql\": \"SELECT name FROM tasks WHERE status != 'done'\"}\n" +
			"  EOF",
		Args: usageArgs(argsByUsage),
		RunE: func(cmd *cobra.Command, args []string) error {
			spec, err := readFileFlag(cmd.InOrStdin(), file, "formula")
			if err != nil {
				return err
			}
			return runLocal(cmd, flags, open, func(l *local) error {
				b, f, err := l.formulas.Create(cmd.Context(), args[0], spec)
				if err != nil {
					return formulaError(cmd, b, "", err)
				}
				return printWrittenFormula(cmd, "Created", b, f, asJSON)
			})
		},
	}
	cmd.Flags().StringVar(&file, "file", "", "read the formula from this file, or from stdin with -")
	cmd.Flags().BoolVar(&asJSON, "json", false, "print the created formula as JSON")
	return cmd
}

// newFormulasUpdateCmd builds the formulas update command, which changes a formula of a bdb from a JSON object of the
// fields to change.
func newFormulasUpdateCmd(flags *globalFlags, open localOpener) *cobra.Command {
	var file string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "update <bdb> <formula> --file <path>",
		Short: "Change a formula of a bdb",
		Long: "update changes a formula of a bdb, by name: only the fields the JSON object holds change, params " +
			"replace the whole list, and \"display\": null resets the display to a table. " + bdbArgHelp + " " +
			formulaSpecHelp,
		Example: "  bdb formulas update Kanban open-tasks --file - <<'EOF'\n" +
			"  {\"sql\": \"SELECT name FROM tasks WHERE status = 'todo'\"}\n" +
			"  EOF",
		Args: usageArgs(argsByUsage),
		RunE: func(cmd *cobra.Command, args []string) error {
			spec, err := readFileFlag(cmd.InOrStdin(), file, "formula")
			if err != nil {
				return err
			}
			return runLocal(cmd, flags, open, func(l *local) error {
				b, f, err := l.formulas.Update(cmd.Context(), args[0], args[1], spec)
				if err != nil {
					return formulaError(cmd, b, args[1], err)
				}
				f.DataAPIKeys = dataAPIKeys(cmd, l, b)[f.ID]
				var note string
				if len(f.DataAPIKeys) > 0 {
					note = fmt.Sprintf("Apps run this formula with the Data API keys %s: they run the new version "+
						"from their next call.", quotedDataAPIKeyNames(f.DataAPIKeys))
				}
				if asJSON {
					return writeJSON(cmd.OutOrStdout(), updatedFormulaJSON{
						formulaDetailJSON: toFormulaDetailJSON(f), Note: note,
					})
				}
				if err := printWrittenFormula(cmd, "Updated", b, f, false); err != nil {
					return err
				}
				if note != "" {
					cmd.PrintErrln(note)
				}
				return nil
			})
		},
	}
	cmd.Flags().StringVar(&file, "file", "", "read the fields to change from this file, or from stdin with -")
	cmd.Flags().BoolVar(&asJSON, "json", false, "print the changed formula as JSON")
	return cmd
}

// newFormulasDeleteCmd builds the formulas delete command, which deletes one of a bdb's formulas.
func newFormulasDeleteCmd(flags *globalFlags, open localOpener) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "delete <bdb> <formula>",
		Short: "Delete a formula of a bdb",
		Long: "delete deletes a formula of a bdb, by name, saying on stderr which Data API keys apps ran it with. " +
			bdbArgHelp,
		Args: usageArgs(argsByUsage),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runLocal(cmd, flags, open, func(l *local) error {
				// The keys are looked up first: deleting the formula forgets them.
				var keys []domain.DataAPIKey
				if shown, f, err := l.formulas.Show(cmd.Context(), args[0], args[1]); err == nil {
					keys = dataAPIKeys(cmd, l, shown)[f.ID]
				}
				b, err := l.formulas.Delete(cmd.Context(), args[0], args[1])
				if err != nil {
					return formulaError(cmd, b, args[1], err)
				}
				_, err = fmt.Fprintf(cmd.OutOrStdout(), "Deleted formula %s from %s\n", args[1], b.Name)
				if err != nil {
					return err
				}
				if len(keys) > 0 {
					cmd.PrintErrf("The apps using the Data API keys %s can no longer run it.\n",
						quotedDataAPIKeyNames(keys))
				}
				return nil
			})
		},
	}
	return cmd
}

// printWrittenFormula prints the formula f a command just created or updated in the bdb b: as JSON under asJSON, or
// as one line naming it with its kind, which the SQL decides, after verb.
func printWrittenFormula(cmd *cobra.Command, verb string, b domain.Bdb, f domain.FormulaDetail, asJSON bool) error {
	if asJSON {
		return writeJSON(cmd.OutOrStdout(), toFormulaDetailJSON(f))
	}
	_, err := fmt.Fprintf(cmd.OutOrStdout(), "%s formula %s in %s (%s)\n", verb, f.Name, b.Name, formulaKind(f))
	return err
}

// formulaKind words the kind of the formula f, which its SQL decides: "view", or "action" with the change it makes
// ("action, inserts").
func formulaKind(f domain.FormulaDetail) string {
	if f.Kind == domain.FormulaKindAction && f.Verb != "" {
		return f.Kind + ", " + f.Verb + "s"
	}
	return f.Kind
}
