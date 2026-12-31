package domain

import (
	"fmt"
	"strings"
)

// DataLoss describes the drop of a table, or of a column, that had more rows than a drop saves. An undo can restore
// the saved rows. The other rows are lost.
type DataLoss struct {
	Table string

	// Column is the dropped column. It is empty when the whole table is dropped. When it is set, Rows and Saved only
	// count the rows that have a value in the column.
	Column string

	// Rows is how many rows there were before the drop.
	Rows int

	// Saved is how many of them were saved: the first ones, in the order of their rowids.
	Saved int
}

// String describes the loss, e.g. `dropping table "loaves" loses 2000 of its 12000 rows for good`.
func (l DataLoss) String() string {
	lost := l.Rows - l.Saved
	if l.Column == "" {
		return fmt.Sprintf("dropping table %q loses %d of its %d rows for good", l.Table, lost, l.Rows)
	}
	return fmt.Sprintf("dropping column %q of table %q loses %d of its %d values for good",
		l.Column, l.Table, lost, l.Rows)
}

// Missing returns what the drop lost, e.g. `2000 of the 12000 rows of table "loaves"`.
func (l DataLoss) Missing() string {
	lost := l.Rows - l.Saved
	if l.Column == "" {
		return fmt.Sprintf("%d of the %d rows of table %q", lost, l.Rows, l.Table)
	}
	return fmt.Sprintf("%d of the %d values of column %q of table %q", lost, l.Rows, l.Column, l.Table)
}

// DataLossError reports a change refused because it loses data for good and nobody confirmed it. The message names no
// surface: each one adds how to confirm.
type DataLossError struct {
	// Losses has one entry per drop of the request that loses data, never empty.
	Losses []DataLoss
}

// Error lists what would be lost, then says how much of each drop can be restored.
func (e *DataLossError) Error() string {
	losses := make([]string, len(e.Losses))
	for i, l := range e.Losses {
		losses[i] = l.String()
	}
	return fmt.Sprintf("%s: only the first %d can be restored", strings.Join(losses, "; "), e.Losses[0].Saved)
}

// Unwrap returns ErrUnconfirmedDataLoss, so errors.Is matches the sentinel.
func (e *DataLossError) Unwrap() error {
	return ErrUnconfirmedDataLoss
}
