package domain

import (
	"errors"
	"testing"
)

// TestDataLossError_Message checks that the error names each table and column with the rows lost, and how many can be
// restored.
func TestDataLossError_Message(t *testing.T) {
	err := &DataLossError{Losses: []DataLoss{
		{Table: "loaves", Rows: 12000, Restorable: 10000},
		{Table: "ovens", Column: "heat", Rows: 10001, Restorable: 10000},
	}}
	want := `dropping table "loaves" loses 2000 of its 12000 rows for good; ` +
		`dropping column "heat" of table "ovens" loses 1 of its 10001 values for good: ` +
		`at most 10000 can be restored`
	if err.Error() != want {
		t.Errorf("message = %s\nwant %s", err, want)
	}
	if !errors.Is(err, ErrUnconfirmedDataLoss) {
		t.Error("errors.Is(err, ErrUnconfirmedDataLoss) = false, want true")
	}
}
