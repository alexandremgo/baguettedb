# SQL capabilities and engine rules

Each bdb is a SQLite database with a few rules of its own, on names, reserved tables, the change log and statement
limits. Check the exact engine version with `SELECT sqlite_version()`; it is
guaranteed to be at least 3.45, so the JSON1 function set, JSONB, and FTS5 are all built in, and so are the math
functions.

## Identifier rules

Every created or renamed-to name (tables, columns, indexes, views, triggers) must start with an ASCII
letter and contain only ASCII letters, digits, and underscores, at most 128 bytes. SQL keywords (e.g.
`order`) are allowed (generated SQL always quotes identifiers) but best avoided, since every later
hand-written query has to double-quote them.

## Reserved `_` prefix (platform tables)

A leading underscore marks a platform-reserved name: the identifier rules exclude it, so user schema
can never take one. Platform tables (e.g. `_change_log`, the per-user undo/redo stacks, skills storage)
live in the same database: **reads on them are always allowed** (for audits, `SELECT` away), but
writes, DDL, and creating new `_`-prefixed objects are denied. SQLite's own `sqlite_*` internals are
likewise off-limits; `sqlite_master` remains readable for schema introspection. A trigger body is checked
when the trigger fires, so a trigger that writes a platform table fails at the statement that fires it,
not at creation. Two more statement shapes are refused: `CREATE TEMP ...` (temporary objects would live
on the shared connection, not in the bdb; use a CTE for intermediate results or a regular table for
scratch data) and `REINDEX` (index maintenance is the platform's job).

## JSON support

JSON values are stored as TEXT, since SQLite has no JSON column type. Declare JSON-holding columns TEXT and
validate with a CHECK constraint:

```sql
CREATE TABLE items (data TEXT CHECK (json_valid(data)))
```

- The full JSON1 function set is available: `json`, `json_extract`, `json_object`, `json_array`,
  `json_set` / `json_insert` / `json_replace` / `json_remove` / `json_patch`, `json_each`, `json_tree`,
  `json_valid`, `json_array_length`, and the `->` / `->>` arrow operators.
- JSONB (`jsonb_*` variants) is available for compact binary storage; `json(...)` converts back to text.
- Expression indexes on extracted paths are supported and used by the query planner:

```sql
CREATE INDEX idx_items_field ON items (json_extract(data, '$.field'))
```

- Formula group params and multi-select lookup params bind as ONE JSON TEXT value; consume them with
  `json_each`, e.g. `WHERE m.id IN (SELECT je.value FROM json_each(:share_among) je)`.

## Full-text search

FTS5 is compiled in: `CREATE VIRTUAL TABLE docs_fts USING fts5(title, body)` works, including BM25
ranking. Caveat: virtual tables are captured only at the DDL level in the change log: direct row
writes into them bypass it, and undoing a DROP restores an empty vtable to be rebuilt from its source.

The right-hand side of `MATCH` is an FTS5 query, in which punctuation is syntax: searching `pain-de-mie`, `node.js` or
`c++` as typed fails with a syntax error, and so does an empty string or NULL. To search for words as a person typed
them, a search box's parameter for instance, wrap them in `fts_all_words(text)`:

```sql
SELECT rowid FROM docs_fts WHERE docs_fts MATCH fts_all_words(:query)
```

It returns the query matching the rows that hold every word of the text, each word quoted so that none of it is read
as syntax. A word ending in a letter or a digit also matches the start of a longer word (`bake` finds `bakery`); one
ending in punctuation is taken whole (`c++`). A text with no word in it matches no row. Like `text_patch`, it runs in
queries and formulas, not from a view, a trigger or a schema expression. Write the FTS5 query yourself when you want
its operators (`OR`, `NOT`, `NEAR`, a column filter).

## Math functions

SQLite's math functions are built in:

- Rounding: `ceil`, `floor`, `trunc`, next to the usual `round` and `abs`, and `mod(x, y)`, which keeps decimals.
- Powers and logarithms: `sqrt`, `pow(x, y)`, `exp`, `ln`, `log10`, `log2`, and `log(base, x)`. `log(x)` alone is base
  10: write `ln(x)` for the natural logarithm.
- Trigonometry, in radians: `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`, their hyperbolic forms, `pi()`,
  and `radians(x)` / `degrees(x)` to convert.

An input with no answer, such as `sqrt(-1)`, `ln(0)` or a text that is not a number, gives NULL, not an error. Dividing
two integers drops the decimals before the function sees them: write `exp(-days / 7.0)`, not `exp(-days / 7)`.

A view, a trigger, an index, a generated column or a CHECK constraint can call them. Such a bdb, once exported, needs a
SQLite that has them too: many builds do, but not all.

## Values apart from the SQL

`{{.ToolExecuteQuery}}` and `{{.ToolExecuteData}}` take the values of a request apart from its SQL. Write a named
placeholder where a value goes, and give the value under that name:

```sql
UPDATE notes SET body = :body WHERE id = :id
```

with `{"body": "It's 20 % rye.", "id": 3}`: the `params` argument of a tool call, `--params` on the command line, or
one `--param name=value` per value there.

- A value arrives exactly as given: no apostrophe to double, nothing to escape, and a line break stays a line break.
  Prefer it for any text that is long, quoted from someone, or holds quotes, backslashes or line breaks.
- A string binds as text, a whole number as an integer, another number as a real, `true` and `false` as 1 and 0,
  `null` as NULL, and an array or an object as its JSON text, ready for `json_extract` or `json_each`. A whole number
  above 2^53 (9007199254740992) in a tool call's `params` may lose its last digits, as any JSON number can: give it
  as a string, which an INTEGER column stores as the exact number.
- On the command line, `--param` always gives text, which SQLite reads as a number where it meets a numeric column
  (`WHERE id = :id`) or a `LIMIT`; `--params` and `--params-file` take a JSON object and give each value its type.
- The statements of one request share the values, each using the names it needs. A placeholder left without a
  value, a value no statement uses, and a bare `?` are refused: placeholders are named.
- A placeholder stands for a value, never for a table or column name. `{{.ToolExecuteSchema}}` takes no values.
- The right-hand side of `MATCH` stays an FTS5 query even when it comes as a value: wrap a person's words in
  `fts_all_words(:query)`.

## Rows in an answer

The MCP tools send the column names once, then each row as a list of values in the same order:

```json
{"columns": ["name", "price"], "types": ["TEXT", "REAL"], "rows": [["Baguette", 1.2], ["Rye", null]]}
```

- `types` holds each column's declared type. It is empty when there is none, as for a computed column or a column
  created without a type: select `typeof(expression)` to know the type of the value.
- Text comes as a string, a number as a number, NULL as `null`, and a BLOB as a base64 string.
- JSON has no number for infinity: it comes as `"Infinity"` or `"-Infinity"`. To write it, put `9e999` or `-9e999` in
  the SQL, since `'Infinity'` is stored as text.

On the command line, `--json` prints each row as an object keyed by column, with the same values.

## Dates and times

SQLite stores a date as text, and its own functions write UTC with nothing in the text saying so: `CURRENT_TIMESTAMP`
and `datetime('now')` give `2026-12-14 21:32:07` in UTC, and `date('now')` gives the UTC day.

- A time a column got from them (`created_at`, `updated_at` and the like) is UTC. Convert it to the user's time before
  you tell them: `21:32` UTC is `22:32` in Paris in winter. In a formula's display, give such a column
  `format: 'timestamp'`, which the app shows in the reader's time zone; `'date'` shows a time as written.
- A date or time a person typed, through a `date` or `datetime` parameter, is stored as typed, with no zone. Show it
  as it is.
- `date('now')` is the UTC day, which differs from the user's day around midnight: from midnight to 1am in Paris in
  winter, it is still yesterday. When you know the user's day, pass it as a value instead.
- Compare and sort stored times as text against values written the same way (`created_at >= datetime('now',
  '-2 days')`), never against a time with a `T` or a zone in it, which sorts differently.

## Editing long text

Edit a long TEXT value (a note, a description, a markdown document) in place: send the part that changes, not the
whole value read and written back.

- `text_patch(text, old, new)` returns `text` with its single occurrence of `old` replaced by `new`. An empty `new`
  deletes the match.

```sql
UPDATE notes SET body = text_patch(body, 'Ship it.', 'Ship it on Friday.') WHERE id = 3
```

- `text_replace_between(text, start, end, new)` replaces one block without sending it, naming it by how it begins
  and how it ends: everything from the first character of `start` to the last character of `end` becomes `new`.
  The anchors are part of the block: repeat one in `new` to keep it.

```sql
UPDATE notes
SET body = text_replace_between(body, '## Risks', 'before launch.', '## Risks
None.')
WHERE id = 3
```

Both fail rather than guess, and the failure rolls the whole request back:

- `old` and `start` must occur exactly once in the text, and `end` exactly once after `start`. A message such as
  `text_patch: old found 3 times` means the match string is too short: quote more of the surrounding text until it
  is unique. Overlapping occurrences count (`aa` is found twice in `aaa`).
- Matching is exact, byte for byte: letter case, spaces and line breaks included.
- A NULL argument or an empty match string is an error.

Give the passage and its replacement as values (see "Values apart from the SQL") and none of the quoting rules below
apply:

```sql
UPDATE notes SET body = text_patch(body, :old, :new) WHERE id = :id
```

When they are written in the SQL instead:

- A line break or a tab goes inside the quotes as it is, as in the example above, or as `char(10)` / `char(9)`
  joined with `||`. SQL has no backslash escapes: `'a\nb'` stores a backslash and an `n`, not a line break, and `\\`
  stores two backslashes, so write a backslash once.
- An apostrophe is doubled (`'it''s'`), never backslashed.
- Update one row at a time (`WHERE id = 3`): the function runs on every row the statement updates.
- `old not found` on a passage that looks right usually means characters that look alike but differ: a typographic
  apostrophe or quote (`’`, `“`), a long dash, a non-breaking space, a trailing space, a Windows line ending
  (`char(13, 10)`) or an accent stored as two characters. Match a shorter passage of plain words, or put plain-word
  anchors around the passage with `text_replace_between`.

For a column edited often, save that statement once as a formula and run it with `{{.ToolRunActionFormula}}`, passing
`id`, `old` and `new`: its parameters carry the passage and the replacement exactly as given too.

Other edits and partial reads need no function: append with `body || char(10) || 'one more line'`, read a slice
with `substr(body, start, length)`, and locate a passage with `instr(body, 'needle')` rather than selecting a long
value whole.

Both functions run in `{{.ToolExecuteQuery}}`, `{{.ToolExecuteData}}` and formulas. Nothing stored in
the schema can call them: a CHECK constraint, an index or a generated column doing so is refused when created, and a
view, a trigger or a column DEFAULT doing so is accepted but fails with `unsafe use of text_patch()` each time it
is used. Such a trigger blocks every write that fires it until it is dropped.

## Change log semantics

Every write (`{{.ToolExecuteData}}`, `{{.ToolExecuteSchema}}`, and formula actions) is captured in `_change_log`,
grouped by `batch_id`: one request (or one formula action run) is one atomic batch and one undo entry.
Entries carry a kind (`DML` or `DDL`). Undo/redo stacks are per-user; use `{{.ToolListChanges}}`,
`{{.ToolUndoLastChange}}` / `{{.ToolRedoLastChange}}`, and `{{.ToolRevertChange}}` (any user's entry, by `change_log_id` or
`batch_id`) rather than editing platform tables, which is denied anyway. Owner-only
`{{.ToolUndoLastChangeAnyone}}` / `{{.ToolRedoLastChangeAnyone}}` operate across users.

A write's answer and `{{.ToolListChanges}}` give the old and new values of each changed row, reduced to what
changed:

- an update only has the columns that changed;
- a text of several lines that an update changed comes as its length and a diff of its changed lines, in
  unified format;
- any other long text comes as its length and an excerpt: around the change for an update, the start of the
  text for an insert or a delete.

To read the whole old and new values of one change, ask `{{.ToolListChanges}}` for that change by its batch id
(`batch_id`, or `--batch` on the command line). A write's answer carries the batch id, unless it changed no row.
On the command line, the values are printed with `--json`.

BLOB values cannot be stored: the change log records each row's values as JSON, which has no binary type, so any
write carrying a non-NULL BLOB, whatever the column's declared type, is refused with a clear error. Keep binary in
a TEXT column as base64 or hex. A BLOB produced by an expression in `{{.ToolExecuteQuery}}` (`x'00ff'`,
`zeroblob()`) is returned as base64.

Reversals are recorded like writes: an undo, redo, or revert produces entries carrying the statement that ran, so
`{{.ToolListChanges}}` shows a reversal by its effect (undoing `CREATE TABLE t` lists `DROP TABLE "t"`). A column
brought back by undoing a `DROP COLUMN` is rebuilt behind the scenes and recorded as the equivalent
`ALTER TABLE … ADD COLUMN`, constraints included. Every write needs free space under the bdb's size limit, a reversal
that re-adds data (a restored column or table) included: once the bdb is full the write is refused with a clear
error: delete rows or drop tables first.

Dropping a table or a column saves its first {{.SnapshotMaxRows}} rows for the undo, in the order of their rowids; the
others are lost for good. An undo, a redo or a revert can drop too: undoing an `ADD COLUMN`, or a
`CREATE TABLE … AS SELECT`, does.
A drop that would lose rows is refused, with how many, and nothing in the request runs. To go ahead, once the bdb's
owner agrees to lose them, send the same request again with `confirm_data_loss` set to true (`--confirm-data-loss` on
the command line). To keep a copy of the rows, export the bdb before that. The answer of the confirmed request says what
was lost, in `data_loss`, and the one of its undo what is missing, in `not_restored`. The drop keeps its `data_loss`
in `{{.ToolListChanges}}`.

## Triggers and undo

The rows a trigger writes are part of the batch that fired it, so undo, redo and revert write them back as
recorded, like the rest of the batch. A trigger that ran again during that replay would write them a second time.
While a replay runs, the function `replaying()` returns 1 (it returns 0 everywhere else), and a trigger that writes a
regular table does not run.

You don't write this condition yourself. When you create a trigger whose body inserts, updates or deletes rows of a
regular table, the platform adds `NOT replaying()` to its `WHEN`, after yours if it has one:
`WHEN (new.qty > 0) AND NOT replaying()`. `sqlite_master` shows the trigger with the condition.

A trigger that only keeps a full-text index (FTS5) in sync is left as written: writes into the index are not in the
change log, so that trigger must run during a replay to keep the index right.

A trigger whose body writes both a regular table and a full-text index is refused at creation: put the index sync in
a trigger of its own.

## Statement limits

The values below are the limits that apply to you on this instance.

- `{{.ToolExecuteQuery}}`: a single read-only SELECT; multi-statement input is not supported.
{{- if .MaxQueryResultRows}} At most
  {{.MaxQueryResultRows}} result rows: a larger result is refused, so add a LIMIT or aggregate; the same cap
  applies to `{{.ToolRunViewFormula}}` results, where a view paginates with `:cursor`/`:limit` or exports as CSV
  instead.
{{- else}} Results are not capped on
  this instance; on a large table, still add a LIMIT or aggregate, and page a `{{.ToolRunViewFormula}}` view with
  `:cursor`/`:limit` or export it as CSV.
{{- end}}
- `{{.ToolExecuteData}}`: {{if .MaxStatementsPerRequest}}up to {{.MaxStatementsPerRequest}}{{else}}any number of{{end}} DML statements per request, {{if .MaxRowsPerRequest}}at most
  {{.MaxRowsPerRequest}} affected rows total{{else}}no cap on
  affected rows{{end}}, atomic (one transaction, one batch, one undo entry).
{{if .MaxConcurrentQueries -}}
- At most {{.MaxConcurrentQueries}} of your requests (queries, writes, schema changes, formula runs) run at the same
  time on an instance; one more is refused with a retry hint, so wait for the running ones rather than firing them
  in parallel.
{{else -}}
- Your requests (queries, writes, schema changes, formula runs) have no concurrency cap on this instance.
{{end -}}
- `{{.ToolExecuteSchema}}`: {{if .MaxStatementsPerRequest}}up to {{.MaxStatementsPerRequest}}{{else}}any number of{{end}} DDL statements per request, atomic. `ALTER TABLE RENAME TO` is
  single-statement only, and a statement referencing an object created by an earlier statement in the
  same request (e.g. `CREATE TABLE foo; CREATE INDEX ... ON foo`) must be split into separate requests.
