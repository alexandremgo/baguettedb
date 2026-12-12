/*
 * Implements the platform's replaying() SQL function.
 *
 *   replaying()    returns 1 while undo, redo or revert replays a change batch on this connection, 0 otherwise.
 *
 * A replay writes back every row the batch recorded, including the rows its triggers wrote, so a trigger that writes a
 * logged table is declared with WHEN NOT replaying(): run again, it would write those rows a second time.
 */

#include "replaying.h"

#include <stddef.h>

/* Returns the connection's replay flag, passed as the function's user data. */
static void replaying(sqlite3_context *ctx, int argc, sqlite3_value **argv) {
    (void)argc;
    (void)argv;
    sqlite3_result_int(ctx, *(int *)sqlite3_user_data(ctx) != 0);
}

int *sqlitelocal_register_replaying(sqlite3 *db) {
    int *flag = sqlite3_malloc(sizeof(int));
    if (flag == NULL) {
        return NULL;
    }
    *flag = 0;
    /* Not deterministic: the value changes during the connection's life. On failure SQLite calls the destructor. */
    if (sqlite3_create_function_v2(db, "replaying", 0, SQLITE_UTF8 | SQLITE_INNOCUOUS, flag, replaying, NULL, NULL,
                                   sqlite3_free) != SQLITE_OK) {
        return NULL;
    }
    return flag;
}
