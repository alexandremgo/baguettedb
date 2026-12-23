package appconv

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

// TestJSONValue checks that a value read from a row is returned as it is, except infinity, which becomes its name.
func TestJSONValue(t *testing.T) {
	tests := []struct {
		name string
		v    any
		want any
	}{
		{"null", nil, nil},
		{"integer beyond 2^53", int64(9007199254740993), int64(9007199254740993)},
		{"real", 1.2, 1.2},
		{"largest real", math.MaxFloat64, math.MaxFloat64},
		{"text", "Baguette", "Baguette"},
		{"blob", []byte{0, 255}, []byte{0, 255}},
		{"infinity", math.Inf(1), "Infinity"},
		{"negative infinity", math.Inf(-1), "-Infinity"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := JSONValue(tt.v); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("JSONValue(%v) = %v (%T), want %v (%T)", tt.v, got, got, tt.want, tt.want)
			}
		})
	}
}

// TestJSONValue_RecordedNumber checks that a number read from the change log keeps its spelling, except one too large
// for a float64, which is how the change log records infinity.
func TestJSONValue_RecordedNumber(t *testing.T) {
	tests := []struct {
		recorded json.Number
		want     any
	}{
		{"9.0e+999", "Infinity"},
		{"-9.0e+999", "-Infinity"},
		{"9007199254740993", json.Number("9007199254740993")},
		{"4.0", json.Number("4.0")},
		{"1e-999", json.Number("1e-999")},
	}
	for _, tt := range tests {
		t.Run(tt.recorded.String(), func(t *testing.T) {
			if got := JSONValue(tt.recorded); got != tt.want {
				t.Errorf("JSONValue(%s) = %v (%T), want %v (%T)", tt.recorded, got, got, tt.want, tt.want)
			}
		})
	}
}
