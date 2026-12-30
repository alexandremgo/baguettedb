package domain

import (
	"errors"
	"testing"
)

// TestDataLossError_Message checks that the error names each table and column with the rows lost, and how many rows an
// undo restores.
func TestDataLossError_Message(t *testing.T) {
	err := &DataLossError{Losses: []DataLoss{
		{Table: "loaves", Rows: 12000, Restorable: 10000},
		{Table: "ovens", Column: "heat", Rows: 10001, Restorable: 10000},
	}}
	want := `dropping table "loaves" loses 2000 of its 12000 rows for good; ` +
		`dropping column "heat" of table "ovens" loses its value in 1 of 10001 rows for good: ` +
		`an undo restores 10000 rows at most`
	if err.Error() != want {
		t.Errorf("message = %s\nwant %s", err, want)
	}
	if !errors.Is(err, ErrUnconfirmedDataLoss) {
		t.Error("errors.Is(err, ErrUnconfirmedDataLoss) = false, want true")
	}
}
