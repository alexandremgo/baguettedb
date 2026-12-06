package service

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
)

// TestResolveDisplaySlots_ColumnEdits checks how resolveDisplaySlots resolves the edit ref of a column:
//
//   - a ref that names the edit slot's action or a row_actions entry is replaced by the action's UUID;
//   - the given display is not modified;
//   - a ref that names no attached formula is refused, and the error names the column;
//   - a ref that names an action outside the row menu is refused, and the error names the column.
func TestResolveDisplaySlots_ColumnEdits(t *testing.T) {
	rowID := domain.FormulaParam{
		Name: domain.ReservedParamRowID, Type: domain.ParamTypeInteger, Source: domain.ParamSourceSelectionSingle,
	}
	// The three actions attached to the bakery's orders view.
	editOrder := &domain.Formula{
		ID: uuid.New(), Name: "edit-order", Kind: domain.FormulaKindAction, StatementVerb: domain.StatementVerbUpdate,
		Params: domain.ParamSchema{
			rowID, {Name: "customer", Type: domain.ParamTypeText, Source: domain.ParamSourcePrompt},
		},
	}
	editLoaves := &domain.Formula{
		ID: uuid.New(), Name: "edit-loaves", Kind: domain.FormulaKindAction, StatementVerb: domain.StatementVerbDelete,
		Params: domain.ParamSchema{
			rowID, {Name: "loaves", Type: domain.ParamTypeInteger, Source: domain.ParamSourcePrompt},
		},
	}
	dropOrder := &domain.Formula{
		ID: uuid.New(), Name: "drop-order", Kind: domain.FormulaKindAction, StatementVerb: domain.StatementVerbDelete,
		Params: domain.ParamSchema{rowID},
	}
	attached := []*domain.Formula{editOrder, editLoaves, dropOrder}

	// ordersDisplay returns the orders view's table display with the given columns.
	ordersDisplay := func(columns ...domain.FormulaDisplayColumn) domain.FormulaDisplay {
		return domain.FormulaDisplay{
			Mode:    domain.DisplayModeTable,
			Columns: columns,
			Slots: domain.FormulaDisplaySlots{
				Edit: "edit-order", Delete: "drop-order", RowActions: []string{"edit-loaves"},
			},
		}
	}

	t.Run("refs become UUIDs and the given display is kept", func(t *testing.T) {
		given := ordersDisplay(
			domain.FormulaDisplayColumn{Column: "day", Format: domain.DisplayFormatDate},
			domain.FormulaDisplayColumn{Column: "loaves", Edit: "edit-loaves"},
			domain.FormulaDisplayColumn{Column: "customer", Label: "Customer", Edit: "edit-order"},
		)

		got, err := resolveDisplaySlots(given, attached, false)
		if err != nil {
			t.Fatalf("got error %v, want none", err)
		}

		want := []domain.FormulaDisplayColumn{
			{Column: "day", Format: domain.DisplayFormatDate},
			{Column: "loaves", Edit: editLoaves.ID.String()},
			{Column: "customer", Label: "Customer", Edit: editOrder.ID.String()},
		}
		if len(got.Columns) != len(want) {
			t.Fatalf("got %d columns, want %d", len(got.Columns), len(want))
		}
		for i := range want {
			if got.Columns[i] != want[i] {
				t.Errorf("column %d: got %+v, want %+v", i, got.Columns[i], want[i])
			}
		}
		if given.Columns[1].Edit != "edit-loaves" || given.Columns[2].Edit != "edit-order" {
			t.Errorf("the given display was modified: %+v", given.Columns)
		}
	})

	refused := []struct {
		name   string
		column domain.FormulaDisplayColumn
		reason string
	}{
		{
			name:   "a ref that names no attached formula",
			column: domain.FormulaDisplayColumn{Column: "oven", Edit: "edit-oven"},
			reason: `"edit-oven"`,
		},
		{
			name:   "an action that is not in the row menu",
			column: domain.FormulaDisplayColumn{Column: "oven", Edit: "drop-order"},
			reason: `"drop-order"`,
		},
	}
	for _, tt := range refused {
		t.Run(tt.name, func(t *testing.T) {
			_, err := resolveDisplaySlots(ordersDisplay(tt.column), attached, false)
			if !errors.Is(err, domain.ErrFormulaDisplayInvalid) {
				t.Fatalf("got error %v, want an invalid display", err)
			}
			for _, part := range []string{`column "oven"`, tt.reason} {
				if !strings.Contains(err.Error(), part) {
					t.Errorf("error %q does not have %q", err, part)
				}
			}
		})
	}
}
