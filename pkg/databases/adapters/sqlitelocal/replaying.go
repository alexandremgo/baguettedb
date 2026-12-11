//go:build cgo

package sqlitelocal

/*
#include "replaying.h"
*/
import "C"

// registerReplaying registers the replaying() SQL function on the connection, reading the flag WithReplaying sets.
func (c *Conn) registerReplaying() error {
	flag := C.sqlitelocal_register_replaying(c.db)
	if flag == nil {
		rc := C.sqlite3_errcode(c.db)
		if rc == C.SQLITE_OK {
			rc = C.SQLITE_NOMEM
		}
		return newError("register_replaying", c.db, rc)
	}
	c.replaying = flag
	return nil
}

// WithReplaying runs fn with replaying() returning 1 for every statement run during fn, triggers included. Nesting
// keeps an outer scope's value. Like WithInternal, it relies on cache.Use serializing goroutines per database.
func (c *Conn) WithReplaying(fn func() error) error {
	prev := *c.replaying
	*c.replaying = 1
	defer func() { *c.replaying = prev }()
	return fn()
}
