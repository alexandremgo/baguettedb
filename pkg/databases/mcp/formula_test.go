package mcp

import (
	"reflect"
	"testing"

	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
)

// TestBuildFormulaRunInput checks that the raw run_formula arguments map is mapped onto a
// service.FormulaRunInput: the "params" object passes through as Params; other arguments are ignored.
func TestBuildFormulaRunInput(t *testing.T) {
	tests := []struct {
		name       string
		args       map[string]any
		wantParams map[string]any
	}{
		{
			name: "scalars and a rowids array pass through",
			args: map[string]any{"params": map[string]any{
				"status": "open",
				"rowids": []any{float64(3), float64(7)},
			}},
			wantParams: map[string]any{"status": "open", "rowids": []any{float64(3), float64(7)}},
		},
		{
			name:       "no params",
			args:       map[string]any{"bdb_id": "abc", "ref": "some-formula"},
			wantParams: nil,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := buildFormulaRunInput(tt.args)
			if !reflect.DeepEqual(got.Params, tt.wantParams) {
				t.Errorf("Params = %#v, want %#v", got.Params, tt.wantParams)
			}
		})
	}
}

// TestEnumOf checks that string-backed values of any type come out as plain strings, in order: a JSON-schema enum
// is compared and serialized as strings, so a value left in its named type would not equal the string it prints as.
func TestEnumOf(t *testing.T) {
	formats := enumOf(domain.DisplayColumnFormats)
	if want := []any{"markdown", "date", "timestamp", "number", "boolean"}; !reflect.DeepEqual(formats, want) {
		t.Errorf("enumOf(formats) = %#v, want %#v", formats, want)
	}

	weekend := enumOf([]domain.DisplayWeekday{domain.DisplayWeekdaySaturday, domain.DisplayWeekdaySunday})
	if want := []any{"saturday", "sunday"}; !reflect.DeepEqual(weekend, want) {
		t.Errorf("enumOf(weekdays) = %#v, want %#v", weekend, want)
	}

	if empty := enumOf([]domain.DisplayColumnFormat{}); len(empty) != 0 {
		t.Errorf("enumOf(no values) = %#v, want an empty list", empty)
	}
}
