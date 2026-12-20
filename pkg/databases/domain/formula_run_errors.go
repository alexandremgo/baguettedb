package domain

import "fmt"

// FormulaKindError reports a formula that was not run because it is not of the kind the caller asked for: a view was
// asked for and the formula is an action, or the other way around. Nothing is executed.
type FormulaKindError struct {
	// Name is the formula's name.
	Name string

	// Kind is the formula's actual kind.
	Kind FormulaKind
}

// Error names the formula and its kind, e.g. `formula "add-task" is an action`.
func (e *FormulaKindError) Error() string {
	kind := "a view"
	if e.Kind == FormulaKindAction {
		kind = "an action"
	}
	return fmt.Sprintf("formula %q is %s", e.Name, kind)
}
