package domain

import (
	"fmt"
	"strings"
)

// DataLoss is what dropping a table or a column takes away for good: only Restorable of its Rows are saved for an undo.
type DataLoss struct {
	Table string

	// Column is the dropped column, empty when the whole table is dropped.
	Column string

	Rows       int
	Restorable int
}

// String describes the loss, e.g. `dropping table "loaves" loses 2000 of its 12000 rows for good`.
func (l DataLoss) String() string {
	lost := l.Rows - l.Restorable
	if l.Column == "" {
		return fmt.Sprintf("dropping table %q loses %d of its %d rows for good", l.Table, lost, l.Rows)
	}
	return fmt.Sprintf("dropping column %q of table %q loses its value in %d of %d rows for good",
		l.Column, l.Table, lost, l.Rows)
}

// DataLossError reports a schema change refused because it loses data for good and nobody confirmed it. The message
// names no surface: each one adds how to confirm.
type DataLossError struct {
	// Losses has one entry per drop of the request that loses data, never empty.
	Losses []DataLoss
}

// Error lists what would be lost, then says how many rows an undo restores.
func (e *DataLossError) Error() string {
	losses := make([]string, len(e.Losses))
	for i, l := range e.Losses {
		losses[i] = l.String()
	}
	return fmt.Sprintf("%s: an undo restores %d rows at most", strings.Join(losses, "; "), e.Losses[0].Restorable)
}

// Unwrap returns ErrUnconfirmedDataLoss, so errors.Is matches the sentinel.
func (e *DataLossError) Unwrap() error {
	return ErrUnconfirmedDataLoss
}
