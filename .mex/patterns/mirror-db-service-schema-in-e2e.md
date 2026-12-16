---
name: mirror-db-service-schema-in-e2e
description: Mirror db-service tables that db-dump.sql lacks into an e2e fixture migration, and prove the DDL is identical.
triggers:
  - "fixture migration"
  - "e2e schema"
  - "re-diff"
  - "PR #804"
  - "blended_learning"
edges:
  - target: patterns/debug-e2e-fixtures.md
    condition: when the e2e run itself fails
  - target: context/data-access.md
    condition: for which tables LMS reads and writes directly
last_updated: 2026-12-14
---

# Mirror db-service schema in e2e

## Context
`e2e/fixtures/db-dump.sql` predates newer db-service tables, and `resetDatabase()` runs only
db-service's `*holistic*.exs` migrations through `mix`. Any other table the LMS reads directly
needs an SQL migration under `e2e/fixtures/migrations/` that matches db-service exactly
(columns and order, CHECKs, partial unique indexes, FKs, functions, triggers). Mocked SQL
cannot prove scoping or trigger behaviour, so the fixture DDL has to be the real thing.
Example: `20261022130000_add_blended_learning_schema.sql` (#442). An `alter table` migration
can be mirrored alone: build the table from the earlier fixture SQL in both scratch DBs, then
run only the new `.exs` into one (as for `20261027100000_add_blended_learning_legacy_conversation.sql`
and `20261030120000_add_blended_learning_screener_feedback.sql`, 2026-10-28; column `COMMENT`s show in the dump, so mirror them). Ignore pg_dump's random
`\restrict` / `\unrestrict` token lines when diffing (`diff -I restrict`).

## Steps
1. Copy the migrations into a temp dir without touching the db-service checkout:
   `git -C ../db-service show <ref>:priv/repo/migrations/<file>.exs > /tmp/<dir>/<file>.exs`.
2. Create two scratch DBs with stub parents (`student`, `"user"`, `school`, `program`, each
   `id bigserial PRIMARY KEY`, matching the dump's `bigint` ids).
3. Run the Ecto migrations into the first DB from `../db-service` (same snippet as
   `applyHolisticDbServiceSchema`, with `Path.wildcard("/tmp/<dir>/*.exs")`). Use the real
   Elixir binaries and `MIX_HOME=$HOME/.mix` (see `debug-e2e-fixtures.md`).
4. Write the SQL by hand in migration order. Apply it to the second DB with
   `psql -v ON_ERROR_STOP=1 -f`.
5. `pg_dump --schema-only --no-owner --no-privileges -T schema_migrations -T student -T '"user"' -T school -T program`
   both DBs and `diff` them. Done only when they are identical.
6. Drop the scratch DBs and temp dir.

## Gotchas
- Ecto names FKs `<table>_<column>_fkey`; Postgres truncates names over 63 characters (with a
  NOTICE), so write the full Ecto name and let Postgres truncate it the same way.
- `references(..., with: [student_id: :student_id])` is a composite FK
  `FOREIGN KEY (col, student_id) REFERENCES t(id, student_id)`, named after the first column.
- Ecto `:string` is `varchar(255)`, `:utc_datetime` and `timestamps()` are `timestamp(0)`.
  Columns added by a later `alter table` go at the end, so keep migration order.
- For an "ensure" migration (idempotent re-create), mirror it with `IF NOT EXISTS` and a
  `DO` block that adds missing CHECKs.
- A migration that seeds rows (`execute("INSERT …")`, e.g. the Mentor Toolkit Resource in
  `20261027120000_add_blended_learning_manage.sql`) needs the same INSERT in the fixture; a
  schema-only dump won't see it, so also compare `SELECT` output from both scratch DBs. A seeded
  list table (`g10_boards`, 43 rows from an Elixir list inserted with `ON CONFLICT DO NOTHING`, #652, 2026-12-14)
  mirrors as one multi-row `INSERT … ON CONFLICT (code) DO NOTHING` in list order; compare `id, code` too. It has no
  FKs, so the scratch DBs need no stub parents; Ecto's `{:array, :string}, default: []` dumps as
  `varchar(255)[] DEFAULT ARRAY[]::varchar[]`. Recent
  `pg_dump` prints a random `\restrict` token per dump; drop those lines before diffing.
- Function bodies are compared verbatim, so copy them exactly. Comments inside a body show up
  in the diff.
- Write a mirror re-runnable, as the Blended Learning ones are: `ADD COLUMN IF NOT EXISTS`,
  `DROP CONSTRAINT IF EXISTS` before each `ADD CONSTRAINT`, `CREATE … IF NOT EXISTS`, and a data
  step guarded by `NOT EXISTS` (e.g. `20261124142920_add_key_to_blended_learning_common_action_items.sql`,
  2026-11-24). Apply it twice to the SQL scratch DB before the diff to prove it. To run only the new
  `.exs` files, point the migrate snippet's `Path.wildcard` at the temp dir holding them; the base
  for both scratch DBs can be the stub parents plus the earlier fixture SQL files the table needs.
- A column retype (`ALTER COLUMN … TYPE … USING …`) is not re-runnable as written: on the second
  run the `USING` expression meets the new type (`btrim(date)` fails). Wrap it in a `DO` block that
  checks `information_schema.columns.data_type` first, as
  `20261210085625_add_registration_window_to_exam_occurrence.sql` does (db-service#915, 2026-12-11).
  The dump only shows the type, so also seed rows the `USING` must convert (blank, spaces, an ISO
  date, NULL) into both scratch DBs and compare `SELECT` output.
- A seed that reads dump rows (e.g. `lms_nvs_exam_config`'s, which joins `exam` by name;
  `20261210101453_create_lms_nvs_exam_config.sql`, #631, 2026-12-11) needs those rows in both scratch
  DBs: add the dump's `COPY` block for that table to the base. Compare the `SELECT` with ids and without
  timestamps. To prove an "insert if missing" step, rerun once with a pre-existing row in both bases
  (an occurrence with dates): both sides must reuse it.
- When the dump's own table is the base (e.g. `student_exam_record`, `exam_occurrence`), build both
  scratch DBs from the dump's DDL for that table (`CREATE TABLE`, sequence, default, pkey, indexes,
  FKs, cut from `db-dump.sql` by line number) plus the earlier fixture SQL that alters it.
- A later migration that replaces a CHECK (as db-service `20260616173000` does for
  `am_eval_benchmarks_status_check`) goes in the same fixture file after the table, in a `DO` block
  that drops and re-adds the CHECK only while `pg_get_constraintdef` still lacks the new value, so a
  second run changes nothing (`20261127120000_add_ai_test_insights_schema.sql`, #554). Confirm which
  migrations touch the tables with `git -C ../db-service grep -l <table prefix> <ref> -- priv/repo/migrations`.

## Verify
- [ ] `diff` of the two schema dumps is empty.
- [ ] The targeted Playwright spec passes against a fresh `resetDatabase()`.

## Update Scaffold
- [ ] Note the mirrored tables in `context/data-access.md`.
