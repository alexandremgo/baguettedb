package domain

import (
	"reflect"
	"testing"
)

// TestTokenizeSQL checks the tokens a SQL text splits into: comments and whitespace skipped, each quote style
// read as one token with its doubled-quote escape (brackets have none), and the parenthesis depth each token sits at.
func TestTokenizeSQL(t *testing.T) {
	type tok struct {
		text  string
		depth int
		kind  tokenKind
	}
	sql := "SELECT f(`a``b`, \"c\"\"d\", [e]]], 'it''s') -- trailing\n/* block */ ;"
	want := []tok{
		{"SELECT", 0, tokenWord},
		{"f", 0, tokenWord},
		{"(", 0, tokenPunct},
		{"`a``b`", 1, tokenQuotedName},
		{",", 1, tokenPunct},
		{`"c""d"`, 1, tokenQuotedName},
		{",", 1, tokenPunct},
		{"[e]", 1, tokenQuotedName},
		{"]", 1, tokenPunct},
		{"]", 1, tokenPunct},
		{",", 1, tokenPunct},
		{"'it''s'", 1, tokenString},
		{")", 0, tokenPunct},
		{";", 0, tokenPunct},
	}
	var got []tok
	for _, tk := range tokenizeSQL(sql) {
		if sql[tk.start:tk.end] != tk.text {
			t.Errorf("token %q spans %q", tk.text, sql[tk.start:tk.end])
		}
		got = append(got, tok{tk.text, tk.depth, tk.kind})
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("tokenizeSQL =\n%v\nwant\n%v", got, want)
	}

	names := map[string]string{"`a``b`": "a`b", `"c""d"`: `c"d`, "[e]": "e", "plain": "plain"}
	for _, tk := range tokenizeSQL("`a``b` \"c\"\"d\" [e] plain") {
		if got := tk.name(); got != names[tk.text] {
			t.Errorf("name of %s = %q, want %q", tk.text, got, names[tk.text])
		}
	}
}
