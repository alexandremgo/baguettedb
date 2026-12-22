package domain

import (
	"bytes"
	"encoding/json"
	"errors"
	"reflect"
	"strconv"
)

// ValuesEqual reports whether a value read from a live row equals a value recorded in the change log. Live values
// are nil, int64, float64, string, or []byte; recorded values are decoded from the change log's JSON as nil,
// json.Number, string, bool, or a JSON array or object. Numbers compare by value across representations, bool
// compares as INTEGER 0/1, []byte compares against the bytes of a string, and a storage-class mismatch (TEXT "1"
// against the number 1) is not equal.
//
// A recorded array or object stands for JSON text: a statement that stores the result of a JSON function has the
// change log record that value as JSON rather than as the text the row holds. It equals live text holding the same
// JSON, whatever the spacing or the order of an object's keys.
func ValuesEqual(live, recorded any) bool {
	switch l := live.(type) {
	case nil:
		return recorded == nil
	case int64:
		if n, ok := recorded.(json.Number); ok {
			nInt, err := n.Int64()
			if err == nil {
				return nInt == l
			}

			nFloat, err := RecordedFloat(n)
			if err == nil {
				return nFloat == float64(l)
			}
			return false
		}

		if b, ok := recorded.(bool); ok {
			return (l == 1 && b) || (l == 0 && !b)
		}

		return false

	case float64:
		if n, ok := recorded.(json.Number); ok {
			nFloat, err := RecordedFloat(n)
			if err == nil {
				return real15(nFloat) == real15(l)
			}
			return false
		}

		return false

	case string:
		if s, ok := recorded.(string); ok {
			return s == l
		}
		return sameJSON(l, recorded)

	case []byte:
		if s, ok := recorded.(string); ok {
			return s == string(l)
		}
		return sameJSON(string(l), recorded)

	default:
		return false
	}
}

// RecordedFloat returns n, a number recorded in the change log, as a float64. The change log records infinity as a
// number too large for a float64, 9.0e+999: it is returned as infinity, not as an error.
func RecordedFloat(n json.Number) (float64, error) {
	f, err := n.Float64()
	if errors.Is(err, strconv.ErrRange) {
		return f, nil
	}
	return f, err
}

// real15 formats f with 15 significant digits, the precision SQLite uses when rendering a REAL into JSON.
func real15(f float64) string {
	return strconv.FormatFloat(f, 'g', 15, 64)
}

// IsRecordedJSON reports whether a value recorded in the change log is a JSON array or object, standing for JSON
// text in the row.
func IsRecordedJSON(recorded any) bool {
	switch recorded.(type) {
	case []any, map[string]any:
		return true
	}
	return false
}

// RecordedJSONText returns the JSON text a recorded array or object stands for, compact, its numbers spelled as
// recorded and its characters unescaped, so the text written back to a row reads as the statement stored it.
func RecordedJSONText(recorded any) (string, error) {
	var text bytes.Buffer
	enc := json.NewEncoder(&text)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(recorded); err != nil {
		return "", err
	}
	return string(bytes.TrimRight(text.Bytes(), "\n")), nil
}

// sameJSON reports whether text holds the JSON array or object recorded. Numbers are compared as spelled: the change
// log embeds the stored JSON as it is, so the same value has the same spelling on both sides.
func sameJSON(text string, recorded any) bool {
	if !IsRecordedJSON(recorded) {
		return false
	}
	dec := json.NewDecoder(bytes.NewReader([]byte(text)))
	dec.UseNumber()
	var live any
	if err := dec.Decode(&live); err != nil || dec.More() {
		return false
	}
	return reflect.DeepEqual(live, recorded)
}
