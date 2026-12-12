/*
 * The platform's replaying() SQL function: true while undo, redo or revert replays a change batch.
 */

#ifndef SQLITELOCAL_REPLAYING_H
#define SQLITELOCAL_REPLAYING_H

#include "sqlite3.h"

/*
 * Registers replaying() on db and returns the flag it reads: 0 when the connection opens, set by the caller around a
 * replay. The flag is allocated here and freed when db closes. Returns NULL when registration fails, the error left on
 * db (or no memory).
 * replaying() is innocuous (SQLITE_INNOCUOUS), so triggers may call it even with trusted_schema off.
 */
int *sqlitelocal_register_replaying(sqlite3 *db);

#endif
