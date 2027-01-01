package domain

import (
	"errors"
	"strings"
)

// sqlToken is one token of a SQL text: a word, a quoted identifier, a string literal or one punctuation character,
// with its byte range in the text and the parenthesis depth it sits at.
type sqlToken struct {
	text       string
	start, end int
	depth      int
	kind       tokenKind
}

type tokenKind int

const (
	tokenWord tokenKind = iota
	tokenQuotedName
	tokenString
	tokenPunct
)

// isWord reports whether the token is the unquoted word w, ignoring case.
func (t sqlToken) isWord(w string) bool {
	return t.kind == tokenWord && strings.EqualFold(t.text, w)
}

// isName reports whether the token can be the name of a table or a column: a word or a quoted identifier.
func (t sqlToken) isName() bool {
	return t.kind == tokenWord || t.kind == tokenQuotedName
}

// name returns the identifier the token spells, its quotes removed and doubled quotes undone.
func (t sqlToken) name() string {
	if t.kind != tokenQuotedName {
		return t.text
	}
	inner := t.text[1 : len(t.text)-1]
	switch t.text[0] {
	case '"':
		return strings.ReplaceAll(inner, `""`, `"`)
	case '`':
		return strings.ReplaceAll(inner, "``", "`")
	}
	return inner
}

// errUnterminated marks a quote or comment left open; tokenizeSQL stops there.
var errUnterminated = errors.New("unterminated")

// tokenizeSQL splits sql into tokens, skipping whitespace and comments. Text it cannot close (an open quote or
// comment) ends the token list.
func tokenizeSQL(sql string) []sqlToken {
	var toks []sqlToken
	depth := 0
	for i := 0; i < len(sql); {
		c := sql[i]
		switch {
		case c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f':
			i++
		case c == '-' && i+1 < len(sql) && sql[i+1] == '-':
			for i < len(sql) && sql[i] != '\n' {
				i++
			}
		case c == '/' && i+1 < len(sql) && sql[i+1] == '*':
			closing := strings.Index(sql[i+2:], "*/")
			if closing < 0 {
				return toks
			}
			i += closing + 4
		case c == '\'' || c == '"' || c == '`' || c == '[':
			end, err := quotedEnd(sql, i)
			if err != nil {
				return toks
			}
			kind := tokenQuotedName
			if c == '\'' {
				kind = tokenString
			}
			toks = append(toks, sqlToken{text: sql[i:end], start: i, end: end, depth: depth, kind: kind})
			i = end
		case isWordByte(c):
			end := i
			for end < len(sql) && isWordByte(sql[end]) {
				end++
			}
			toks = append(toks, sqlToken{text: sql[i:end], start: i, end: end, depth: depth, kind: tokenWord})
			i = end
		default:
			if c == ')' && depth > 0 {
				depth--
			}
			toks = append(toks, sqlToken{text: sql[i : i+1], start: i, end: i + 1, depth: depth, kind: tokenPunct})
			if c == '(' {
				depth++
			}
			i++
		}
	}
	return toks
}

// quotedEnd returns the index just past the quoted token starting at sql[start]: a string or an identifier, with a
// doubled quote standing for itself, or a [bracketed] identifier.
func quotedEnd(sql string, start int) (int, error) {
	closing := sql[start]
	if closing == '[' {
		closing = ']'
	}
	for i := start + 1; i < len(sql); i++ {
		if sql[i] != closing {
			continue
		}
		if closing != ']' && i+1 < len(sql) && sql[i+1] == closing {
			i++
			continue
		}
		return i + 1, nil
	}
	return 0, errUnterminated
}

// isWordByte reports whether c can be part of an unquoted word: an ASCII letter, a digit, an underscore, a dollar
// sign, or any byte of a non-ASCII character.
func isWordByte(c byte) bool {
	return c == '_' || c == '$' || c >= 0x80 ||
		(c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
}
