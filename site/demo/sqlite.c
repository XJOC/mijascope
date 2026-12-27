// Compile the same SQLite amalgamation the application pins, with no host filesystem.
#include "sqlite3.c"

#define EXPOSE(name) __attribute__((export_name(#name)))
static sqlite3 *db;
static sqlite3_stmt *statement;
static int ticks;

static int budget(void *unused) { return ++ticks > 5000; }
static int allow(void *ctx, int action, const char *a, const char *b, const char *c, const char *d) {
    switch (action) {
        case SQLITE_SELECT:
        case SQLITE_READ:
        case SQLITE_FUNCTION:
        case SQLITE_RECURSIVE:
            return SQLITE_OK;
        default:
            return SQLITE_DENY;
    }
}

EXPOSE(reserve) char *reserve(int size) { return sqlite3_malloc(size); }
EXPOSE(release) void release(char *ptr) { sqlite3_free(ptr); }
EXPOSE(open_db) int open_db(void) {
    if (sqlite3_initialize() != SQLITE_OK) return 1;
    if (sqlite3_open(":memory:", &db) != SQLITE_OK) return 1;
    sqlite3_hard_heap_limit64(16 * 1024 * 1024);
    return SQLITE_OK;
}

EXPOSE(seed) int seed(char *sql) { return sqlite3_exec(db, sql, 0, 0, 0); }
EXPOSE(seal) int seal(void) {
    sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL);
    sqlite3_limit(db, SQLITE_LIMIT_ATTACHED, 0);
    sqlite3_limit(db, SQLITE_LIMIT_SQL_LENGTH, 32768);
    sqlite3_limit(db, SQLITE_LIMIT_COMPOUND_SELECT, 12);
    sqlite3_limit(db, SQLITE_LIMIT_EXPR_DEPTH, 48);
    sqlite3_limit(db, SQLITE_LIMIT_FUNCTION_ARG, 32);
    sqlite3_limit(db, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 512);
    sqlite3_progress_handler(db, 1000, budget, NULL);
    return sqlite3_set_authorizer(db, allow, NULL);
}

EXPOSE(prepare) int prepare(char *sql) {
    const char *tail = 0;
    ticks = 0;
    int rc = sqlite3_prepare_v3(db, sql, -1, SQLITE_PREPARE_NO_VTAB, &statement, &tail);
    if (rc != SQLITE_OK) return rc;
    while (*tail && sqlite3Isspace(*tail)) tail++;
    if (*tail || !statement || !sqlite3_stmt_readonly(statement)) return SQLITE_AUTH;
    return SQLITE_OK;
}

EXPOSE(finish) void finish(void) { sqlite3_finalize(statement); statement = 0; }
EXPOSE(step) int step(void) { return sqlite3_step(statement); }
EXPOSE(columns) int columns(void) { return sqlite3_column_count(statement); }
EXPOSE(name) const char *name(int i) { return sqlite3_column_name(statement, i); }
EXPOSE(kind) int kind(int i) { return sqlite3_column_type(statement, i); }
EXPOSE(number) double number(int i) { return sqlite3_column_double(statement, i); }
EXPOSE(text) const unsigned char *text(int i) { return sqlite3_column_text(statement, i); }
EXPOSE(size) int size(int i) { return sqlite3_column_bytes(statement, i); }
