package domain

import (
	"errors"
	"fmt"
)

// Formula kinds.
const (
	FormulaKindView   = "view"
	FormulaKindAction = "action"
)

// FormulaRun is the outcome of running a formula. A view's Result holds its rows, and when the view paginates,
// HasMore reports more rows and NextCursor is the cursor parameter that fetches them. An action's Result holds the
// rows it changed.
type FormulaRun struct {
	Result     QueryResult
	HasMore    bool
	NextCursor *int64
}

// Formula parameter sources: where the value of a parameter comes from when the app runs the formula. Every one of
// them is passed the same way from the command line.
const (
	ParamSourcePrompt          = "prompt"
	ParamSourceLookup          = "lookup"
	ParamSourceSelectionSingle = "selection-single"
	ParamSourceSelectionBulk   = "selection-bulk"
	ParamSourceReorder         = "reorder"
	ParamSourcePagination      = "pagination"
	ParamSourceWindow          = "window"
)

// FormulaDetail is a formula with what running it takes: its parameters, and the SQL it runs.
type FormulaDetail struct {
	ID          string
	Name        string
	Label       string
	Description string
	Kind        string

	// Verb is the formula's most consequential statement verb: select, insert, update or delete.
	Verb   string
	Hidden bool
	SQL    string
	Params []FormulaParam

	// DataAPIKeys names the Data API keys apps run the formula with, as the account may see them.
	DataAPIKeys []DataAPIKey

	// AttachedToFormulaID is the ID of the view the formula is attached to, empty for a top-level formula.
	AttachedToFormulaID string

	// DisplayOrder is the formula's position among its siblings, lower first.
	DisplayOrder int

	// Display is how the app renders a view's rows, nil for the default table and for an action.
	Display *FormulaDisplay
}

// FormulaDisplay is a view's display config: its mode, a role, format, label, edit action or hidden flag per result
// column, the attached formulas filling its slots, and a calendar's window.
type FormulaDisplay struct {
	Mode    string
	Columns []FormulaDisplayColumn
	Slots   FormulaDisplaySlots
	Window  *FormulaDisplayWindow
}

// FormulaDisplayColumn is how a view shows one of its result columns.
type FormulaDisplayColumn struct {
	Column string
	Role   string
	Format string
	Label  string
	Edit   string
	Hidden bool
}

// FormulaDisplaySlots names, by ID, the attached formulas filling a view's slots. Bulk and RowActions are ordered
// lists, in their render order.
type FormulaDisplaySlots struct {
	Add        string
	Toggle     string
	Edit       string
	Delete     string
	Detail     string
	Reorder    string
	Move       string
	Bulk       []string
	RowActions []string
}

// IsEmpty reports whether no slot is filled.
func (s FormulaDisplaySlots) IsEmpty() bool {
	return s.Add == "" && s.Toggle == "" && s.Edit == "" && s.Delete == "" && s.Detail == "" && s.Reorder == "" &&
		s.Move == "" && len(s.Bulk) == 0 && len(s.RowActions) == 0
}

// FormulaDisplayWindow is the days a calendar shows: from WeekStart to WeekEnd every week, or Days days from Start.
type FormulaDisplayWindow struct {
	WeekStart string
	WeekEnd   string
	Start     string
	Days      int
}

// DataAPIKey names a Data API key an app runs a bdb's formulas with, never its value.
type DataAPIKey struct {
	ID   string
	Name string
}

// FormulaParam is one parameter a formula declares.
type FormulaParam struct {
	Name string

	// Type is the value's type (text, integer, float, boolean, date, datetime, time), or group for a list of rows
	// each made of Fields.
	Type   string
	Source string

	// Required reports that a run must give a value, while When holds when it is set.
	Required bool

	// Default is the value an omitted parameter takes, empty for none; Defaults is a multi-select's default set.
	Default  string
	Defaults []string

	// Options is the closed set of values the parameter accepts, empty when any value of its type goes.
	Options []FormulaOption

	// Multiple reports that the value is a list, given as a JSON array.
	Multiple bool

	// Lookup is where a lookup parameter's values come from, nil for any other source.
	Lookup *FormulaLookup

	// When is the condition on another parameter under which the parameter applies, nil when it always does.
	When *FormulaParamWhen

	Fields []FormulaParam
}

// FormulaOption is one value a parameter with options accepts, and the label the app shows for it.
type FormulaOption struct {
	Value string
	Label string
}

// FormulaLookup is the table column a lookup parameter's values come from, and the column the app shows for each.
// AllowNew reports that a value the column doesn't hold yet is accepted too.
type FormulaLookup struct {
	Table       string
	ValueColumn string
	LabelColumn string
	AllowNew    bool
}

// FormulaParamWhen is a condition on the value of the parameter Param: Op (eq, ne, lt, lte, gt or gte) compares it
// with Value.
type FormulaParamWhen struct {
	Param string
	Op    string
	Value string
}

// ParamValueError reports a value given for one of a formula's parameters, or the lack of one, that the parameter
// refuses.
type ParamValueError struct {
	Param string

	// Problem says what is wrong, as a predicate of the parameter, e.g. `expects an integer, got "four"`.
	Problem string
}

// Error names the parameter, then the problem.
func (e *ParamValueError) Error() string {
	return fmt.Sprintf("parameter %q %s", e.Param, e.Problem)
}

// FormulaKindError reports a formula that was not run because it is not of the kind the command runs.
type FormulaKindError struct {
	// Name is the formula's name, and Kind its actual kind: FormulaKindView or FormulaKindAction.
	Name string
	Kind string
}

// Error names the formula and its kind.
func (e *FormulaKindError) Error() string {
	article := "a"
	if e.Kind == FormulaKindAction {
		article = "an"
	}
	return fmt.Sprintf("formula %q is %s %s", e.Name, article, e.Kind)
}

// ErrFormulaNotFound reports a formula reference that matches no formula in the bdb.
var ErrFormulaNotFound = errors.New("no formula")

// FormulaRefusedError reports a formula the databases app refused for a rule of how to write one, which the formulas
// manual explains.
type FormulaRefusedError struct {
	Err error
}

// Error returns the refusal as the databases app words it.
func (e *FormulaRefusedError) Error() string {
	return e.Err.Error()
}

// Unwrap returns the refusal.
func (e *FormulaRefusedError) Unwrap() error {
	return e.Err
}

// Export is a bdb's database written out: its size, and the one-time passphrase that opens it.
type Export struct {
	SizeBytes  int64
	Passphrase string
}
