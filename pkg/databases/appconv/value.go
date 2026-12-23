package appconv

import (
	"encoding/json"
	"errors"
	"maps"
	"math"
	"strconv"
)

// JSONValue returns the SQL value v in the form a JSON answer carries it. JSON has no number for infinity, so an
// infinite value becomes the text "Infinity" or "-Infinity". Any other value is returned as it is.
//
// v is a value read from a row (nil, int64, float64, string or []byte), or a value read from the change log, whose
// numbers are json.Number.
func JSONValue(v any) any {
	switch n := v.(type) {
	case float64:
		return jsonFloat(n)
	case json.Number:
		return jsonNumber(n)
	default:
		return v
	}
}

// JSONValues returns a copy of values, keyed by column, with each value converted by JSONValue. It returns nil when
// values is nil.
func JSONValues(values map[string]any) map[string]any {
	converted := maps.Clone(values)
	for column, v := range converted {
		converted[column] = JSONValue(v)
	}
	return converted
}

// jsonFloat returns f, or its name when it is infinite.
func jsonFloat(f float64) any {
	switch {
	case math.IsInf(f, 1):
		return "Infinity"
	case math.IsInf(f, -1):
		return "-Infinity"
	default:
		return f
	}
}

// jsonNumber returns n as it is spelled, or the name of infinity when n is too large for a float64. The change log
// records infinity as such a number: 9.0e+999.
func jsonNumber(n json.Number) any {
	f, err := n.Float64()
	if errors.Is(err, strconv.ErrRange) {
		return jsonFloat(f)
	}

	return n
}
