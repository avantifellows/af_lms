---
name: data-access
description: The data backends and the reads-vs-writes split — when to use Postgres directly, the DB Service proxy, BigQuery, DynamoDB, or S3. Load before any read or write.
triggers:
  - "database"
  - "query"
  - "write"
  - "read"
  - "db service"
  - "bigquery"
  - "dynamodb"
  - "s3"
  - "fetch"
  - "sql"
edges:
  - target: context/architecture.md
    condition: when seeing how data access fits the overall request flow
  - target: context/conventions.md
    condition: when writing the SQL / route code around the access
  - target: patterns/db-service-write.md
    condition: when adding a write that must proxy to the DB Service
  - target: patterns/add-api-route.md
    condition: when adding a route that reads or writes
last_updated: 2026-12-16
---

# Data Access

Five backends. Picking the wrong one for a write is a real bug — read this before touching data.

## 1. PostgreSQL — `query()` (the default)
`import { query } from "@/lib/db"` → `query<RowType>(sql, params)`. Returns `rows`.
- **All reads** (lists, dashboards, detail pages, scope resolution).
- **Direct writes** for LMS-owned tables only: PM visits (`lms_pm_school_visits`, `lms_pm_school_visit_actions`), curriculum (including Curriculum Plans: `lms_curriculum_plans`, `lms_curriculum_plan_chapters`, `lms_curriculum_plan_assignments`, written through `src/lib/curriculum-plans.ts` (Plan Assignments, by plan and by Centre, plus Centre coverage through `src/lib/curriculum-plan-assignments.ts`) in `withTransaction()` with the plan row locked `FOR UPDATE`; the plan schema preflight (`checkCurriculumPlansSchema`) lists every column those writes use, audit columns included, so a partly applied migration 503s; db-service owns their migrations, mirrored by `e2e/fixtures/migrations/20261019120000_add_lms_curriculum_plans.sql` and `20261023091700_widen_lms_curriculum_plan_exam_tracks.sql`, which lets `exam_tracks` include `cet` and indexes the remaining foreign keys), permissions/centre tables, Holistic Mentorship product records, intervention flags (`lms_student_intervention_flags` + append-only `lms_student_intervention_flag_updates`; a DB trigger allows only clearing `body`; mirrored for e2e, idempotently, by `e2e/fixtures/migrations/20261027130000_add_lms_student_intervention_flags.sql`), AI Test Insights requests and sessions (`ai_test_insight_*`, db-service-owned DDL; see "AI Test Insights tables" below), and NVS Exam switches (`lms_nvs_exam_config`; db-service migrates and seeds it; mirrored for e2e by `e2e/fixtures/migrations/20261210101453_create_lms_nvs_exam_config.sql`; see its paragraph below).
- Holistic Profile regeneration first records an attributable request atomically in Postgres, then calls the configured ETL collection endpoint at `/{request_key}/enqueue` with the matching `APP_ENV` in the body. No Student data is sent. Ambiguous network outcomes remain queued for retry; confirmed rejection is recorded as failed without replacing the previous Profile.
- Curriculum eligible Centres (#417) have one definition: `src/lib/curriculum-eligible-centres.ts`. `ELIGIBLE_CENTRE_TRACKS_FROM_SQL` (`centres c` + `school s` + `centre_exam_tracks cet`) and `ELIGIBLE_CENTRE_SQL` (active, physical, JNV) are static fragments. Plan assignment (by plan, by Centre, Centre coverage) and the Curriculum Summary's `scoped_centres` both build their queries from them, so the Centres you can assign match the Centres the Summary shows. `loadTracksWithContent(db, { gradeIds } | { gradeNumbers })` returns the Grade's in-syllabus LMS Chapter Exam Config tracks, keyed by Grade number. Change the rule there, never in a copy.
- Multi-statement writes: `withTransaction(async (client) => { ... })` (no nesting — it throws).
- Pool is a singleton (10 conns, 15s `statement_timeout`, 5s connect timeout). **Always `$1` placeholders.** This module is server-only — never import it (transitively) into a client component.
- DB naming: Ecto — `inserted_at`/`updated_at`, snake_case, server TZ UTC. Derive IST dates in SQL: `(NOW() AT TIME ZONE 'Asia/Kolkata')::date`.

**Documents are read from Postgres, written through the DB Service.** `lms_student_documents` is
read directly by `listDocumentTypesForStudents` (`src/lib/student-documents.ts`) for the Enrollment
tab's Data completeness table (#468): one `SELECT DISTINCT student_id, document_type ... WHERE
student_id = ANY($1::bigint[]) AND deleted_at IS NULL` for the whole School, behind
`GET /api/schools/[code]/document-status`. (The older per-Student consent summary went with the NVS
Admission row in #645.) Uploads and deletes stay on the DB Service. `storeExamAcknowledgement`
(`src/lib/store-exam-acknowledgement.ts`) also reads `lms_student_documents` directly by S3 key
(`pages @> ...::jsonb`) before cleaning up S3 on an uncertain DB Service error.

**Exam registration history (`student_exam_record_history`, db-service#889)** is written only by the
DB Service (in the same transaction as every `/student-exam-record` and linked
`/lms-student-document` write; callers pass optional `history_source` and `history_actor_email` as
top-level JSON params on POST/PATCH or query params on DELETE) and read directly from Postgres via
`listExamRecordHistory` / `tryListExamRecordHistory` (`src/lib/exam-record-history.ts`, capped at 50
newest-first, failing soft when the table is missing). E2E mirrors the three db-service#889 schema
migrations (`20261125120000_add_exam_link_to_lms_student_documents.sql`,
`20261130193832_add_exam_acknowledgement_record_check_to_lms_student_documents.sql`, and
`20261130193835_create_student_exam_record_history.sql`, all re-runnable and `pg_dump`-verified
identical to Ecto).

**G10 Boards (`g10_boards`, db-service#921, #645)** are owned and migrated by db-service
(its `create_g10_boards` migration): 43 boards (`code`, `name`, `board_group` National / State /
Open schooling, `sort_order` 1–43, `is_active`, `search_aliases` for older short forms), unique
`code` (`g10_boards_code_unique`); `student.g10_board` stores the `code`. LMS only reads the table,
through `getG10Boards` (`src/lib/g10-boards-read.ts`), and never writes it. E2E mirrors it, rows included, in
`e2e/fixtures/migrations/20261214123329_create_g10_boards.sql` (re-runnable; DDL and `SELECT` rows
verified identical to Ecto at db-service `8243c51f`); `e2e/tests/g10-boards-fixture.spec.ts` checks
the 43 rows after a fresh reset against the PRD's board table. The same PR's one-time `PWD-` Category
fix is production data repair and is not mirrored.

**NVS Exam Data columns (db-service#915, af_lms#613; ADR 0017).** `student_exam_record` gains
`application_status` (varchar, not null, default `applied`, CHECK `applied` | `not_applied`; rows
written before it read `applied`), `not_applied_reason` (text) and `session_not_applied` (jsonb).
`exam_occurrence` gains `registration_start_date` (date), `registration_end_date` changes from
free text to a date, and `exam_occurrence_exam_id_year_session_unique_index` makes
`(exam_id, year, COALESCE(exam_session, 0))` unique. Both tables stay DB Service-written. E2E
mirrors the two `db-service#915` migrations (`20261214124701_add_application_status_to_student_exam_record.exs`
and `20261214124702_add_registration_window_to_exam_occurrence.exs`) as
`20261210085623_add_application_status_to_student_exam_record.sql`
and `20261210085625_add_registration_window_to_exam_occurrence.sql` (re-runnable,
`pg_dump`-verified identical to Ecto, slice #630).

**Existing exam readers skip not-applied rows (slice #632).** A `student_exam_record` row means "this
Student applied" only when `application_status = 'applied'`; the Exam Data Tab also stores
`not_applied` rows. So these reads filter on `ser.application_status = 'applied'` in SQL, and treat a
not-applied row as if it did not exist: `listStudentExamRecords` (Edit Student → Exams list, and
through it the acknowledgement route's "is this the Student's registration" check, 404),
`listExamSummariesForStudents` (roster "Exams applied" tags and Data completeness: a Student with
only a not-applied row for an expected exam is still "Not registered for <exam>"),
`getExamPasswordSource` (Exams tab reveal: 404 "No password stored", as for another Student's row)
in `src/lib/student-exam-records.ts`; `listSavedRecords` in `src/lib/blended-learning-jee-form.ts`
(JEE form number, sessions and `passwordSaved`); `jeeCiphertext` in
`src/lib/blended-learning-jee-password.ts` (404 "No password saved"). None selects a password column
it did not already select. The write paths plan on every row (slice #633, below). The Exams
history labels the new fields (`exam-record-history-format.ts`): Status Applied / Not applied (left
out of added and removed entries where it is just `applied`), Reason not applied, Sessions not
applied as "Session 1 (reason), Session 2" (the server passes the map on only as whole-number
session keys with a reason; it is never printed raw), retirement reason `marked_not_applied` and
source `nvs_exam_data` ("Exam Data tab"). **Deploy order:** these reads select `application_status`,
which does not exist before #915's migration, so db-service#915 must be deployed to an environment
before this af_lms code is; on an older schema the Exams tab, roster tags and JEE form reads fail
(the roster degrades to "exams not read"). E2E proof: `exams-tab.spec.ts` seeds an applied JEE
Advanced row and a not-applied CUET row holding a legacy password, and checks neither the card tag,
the Exams tab, the reveal nor an acknowledgement request sees the CUET row.

**Existing exam writers turn a not-applied row applied (slice #633).** The Exams tab save
(`PUT /api/students/[id]/exam-records`) and the Blended Learning JEE form's Filled save never
create a second row for an exam the Student has a not-applied row for, and never trip
db-service#915's rule that a session can't be both applied and not applied. Each plans on an
unfiltered read used for nothing else: the Exams tab's `listExamRecordWriteStates`
(`student-exam-records.ts`: id, exam, `application_status`, `session_not_applied` of every row; no
number, no password; nothing it returns is shown) and the JEE form's `examRecordPlan` (now also
selecting those two columns). An added exam on the Exams tab (no applied row for it) with a
not-applied row of the same exam **and year** PATCHes that row (the oldest of that year) instead of
POSTing, matching db-service#915's claim, so a 2026 add never takes a 2027 not-applied entry; the JEE form already
targeted the 2027 JEE Mains row whatever its status. A not-applied → applied PATCH, and any PATCH
that changes a row's `sessions_applied` (null → `[1]` counts), also sends
`application_status: "applied"` and the row's `session_not_applied` without the sessions now
applied for, null once empty (`appliedSessionKeys` in `db-service-exam-records.ts`; entries keep
only `reason`). A PATCH that keeps the sessions (a number or password change) sends what it sent
before, and an unchanged save sends nothing. The number clash checks are unchanged (applied rows
only; a not-applied row holds no number), the Exams tab can still remove only the rows it shows,
and no screen sends `not_applied`. A flipped row keeps any password it held (as the DB Service's own
claim does). `exams-tab` and `blended-learning-jee-form` specs assert the new keys in the request
bodies. Since #643 the DB Service stub (`e2e/helpers/db-service-stub.mjs`) also follows db-service#915
for `/student-exam-record` (status rules, the POST's row matching and claim, flips clearing number
and sessions, the `session_not_applied` overlap 422, the new fields in its history), checked against
db-service's controller tests, not af_lms code. Since #644 it also follows #915 for
`/exam_occurrence` (`POST`; `PATCH` and `PUT` update the fields sent; fields may be nested under
`exam_occurrence`; dates `YYYY-MM-DD`, null or "" clears, anything else 422 "is invalid"; `exam_id`
and `year` required; Closes before Opens 422 on `registration_end_date`; a second occurrence for
the same exam, year and session 422 on `exam_id`; ids rendered as JSON numbers), and
`exam-data-admin.spec.ts` proves an Admin's dates, Add exam, Hide and switch-off on
`/admin/nvs-exams` reach a School's Exam Data Tab on its next load, by SQL and on screen.

**`lms_nvs_exam_config` (NVS Exam switches; af_lms#613/#629; ADR 0017) is LMS-owned and written
directly** (no DB Service API; the Exam Data Tab reads it). Since #640 `/admin/nvs-exams` reads it
too, through the same `listNvsExams` (`loadNvsExamAdminList` in `src/lib/exam-data.ts`, every exam
including hidden ones, behind `requireAdmin`). Since #641 `PATCH /api/admin/nvs-exams/[id]` writes
it, in one transaction (`withTransaction`): `lockNvsExam(client, id, 2027)` reads the one row with
its `exam_occurrence_id` and locks the config row (`FOR UPDATE OF c`; 404 when not on this year's
list), so two Admins' changes to one exam run one after the other; `nvsExamSwitchesAfter` in the
rules module applies the PRD §7 switch table to that locked row, and `saveNvsExamSwitches(client, …)`
stores `visible`, `to_record_off` and `updated_by` (the Admin's email, on every change) with one
parameterised `UPDATE`. The answer is `{ exam }`, that one exam as stored (`nvsExamAdminRow`), built
from the locked read, so no list read can fail after a save; the screen replaces only that row. **Registration dates are not written here:** they belong to
the shared `exam_occurrence` and go through the DB Service first, via
`updateExamOccurrenceRegistrationWindow` in `src/lib/db-service-exam-occurrences.ts` (`PATCH
${DB_SERVICE_URL}/exam_occurrence/:id` with both `registration_start_date` and
`registration_end_date`, `YYYY-MM-DD` or null; note the underscore path, unlike
`/student-exam-record`). The DB Service call is made inside the transaction, under the lock, and
the config row is written only after it succeeds; a refusal or failure answers 502 and changes
nothing. If the config write (or the commit) then fails, the dates are saved and the rest is not:
the route answers 500 `{ error: "The dates were saved, but In To record was not updated. Please
save the dates again.", datesSaved: true }`, and the screen shows that message and reloads the list. Closes before Opens is refused (400) before any DB Service call.
Since #642 `POST /api/admin/nvs-exams` (Add exam) **inserts** config rows: `findExamOccurrence`
(one parameterised read of `exam_occurrence` LEFT JOIN `lms_nvs_exam_config` by exam, year and
`COALESCE(exam_session, 0)`, saying whether it is already on the list) decides between reusing the
occurrence (dates sent only, through `updateExamOccurrenceRegistrationWindow`, which now sends only
the date keys given) and creating one through the DB Service (`createExamOccurrence`: `POST
${DB_SERVICE_URL}/exam_occurrence` with `exam_id`, `year`, `exam_session` and both dates, answers the
new id); then `insertNvsExamConfig` writes the row with `ON CONFLICT (exam_occurrence_id) DO
NOTHING`, so a retry after a half-finished attempt completes it. The `exam` row is read by id
(`getExam`) and must be on `COMPETITIVE_EXAM_NAMES`. The admin read also lists the exams that can
still be added (`listExamOptions` from `src/lib/student-exam-records.ts`, minus what is on the list).
af_lms never writes the `exam` table. db-service owns its migration `20261214124703_create_lms_nvs_exam_config.exs`, folded
into db-service#915. One row per NVS Exam: `exam_occurrence_id` (not null, FK → `exam_occurrence`,
unique index `lms_nvs_exam_config_exam_occurrence_id_index`), `exam_preparing_for` (nullable,
CHECK `Engineering` | `Medical` | `CA` | `CLAT` | `NDA`), `visible` (default true), `to_record_off`
(the manual-off override, default false), `updated_by` (Admin email), timestamps. Its id is the
NVS Exam id. The migration seeds the 15 starting NVS Exams for exam year 2027 (an `exam_occurrence`
per exam and session, created only if missing and with no registration dates, plus a visible,
override-off config row; an `exam` name missing from an environment is skipped silently, so check
for 15 rows after deploying). E2E mirrors it, seed included, as
`e2e/fixtures/migrations/20261210101453_create_lms_nvs_exam_config.sql` (mirroring
`20261214124703_create_lms_nvs_exam_config.exs`, re-runnable; `pg_dump`-identical, and the seed gives the same rows as the `.exs`; slice #631), so a
fresh `resetDatabase()` has 15 config rows: JEE Mains sessions 1 and 2, JEE Advanced, KCET, MHT CET,
GUJCET and WBJEE (Engineering), NEET (Medical), CA, CLAT, NDA, and CUET, NIFTEE, NCHMJEE and NEST
(no Exam Preparing For). Since #634 the Exam Data Tab reads it (the admin screen writes it, above):
`listNvsExams(examYear)` in server-only `src/lib/nvs-exam-list.ts` is one parameterised read of
`lms_nvs_exam_config ⋈ exam_occurrence ⋈ exam` for the year (hidden rows included; registration
dates selected `::text` so no time zone shifts a calendar date; bigint ids converted to numbers).
`loadExamData` (`src/lib/exam-data.ts`) keeps the visible ones, sorts them and applies effective
*In To record* for the server's IST date (`getTodayIST`), all through the client-safe rules module
`src/lib/nvs-exam-rules.ts`. No password column is read. The tab's overview (#635: To record,
Opening soon, Other exams, Dates not announced yet) adds no query: the browser derives it from this
read's `exams` and `today` with the same rules module, so card states are as of the last load.

**Exam Data Tab Students (#636).** `loadExamData({ schoolId, canEdit, today })` also returns
`students`: the School's listed Students (`isExamDataStudent` over `getSchoolRoster`, roster order;
a roster row with no student record is left out) with `applications` and `sharedNumbers` keyed by
NVS Exam id. It reads the roster with `getSchoolRoster(schoolId, { examRecords: false })`: that
option skips the roster's exam-registration summaries, whose SQL names the password columns
(`has_password`), so **no SQL this route sends names a password column** (the route test asserts
it over a roster with CoE Students). Then one parameterised read of `student_exam_record` for the
listed Students' ids, `exam_year = LATEST_EXAM_YEAR` (2027) and the `exam` ids of the visible NVS
Exams (`listNvsExams` now also returns `examId`), oldest row first; no read when there is no
listed Student or no visible exam. Rows are read by Student, not by School, so entries follow a
Student who moves, and a dropout's or leaver's are simply never asked for. `examApplicationsFor`
(rules module, PRD §5) maps a Student's rows onto each visible exam: target row = oldest `applied`
row for the `exam_id`, else the oldest; an exam without a session is Applied (the row's number) or
Not applied (`not_applied_reason`); a JEE Mains session `s` is Applied when `s` is in
`sessions_applied` of an `applied` row, Not applied when `"s"` is a key of `session_not_applied`
(that key's reason), otherwise Not recorded. `sharedNumbers[examId]` is an `applied` row's number,
offered to every visible session of it that is not Applied (so a row recorded elsewhere without
sessions offers it to both sessions, and a session marked Not applied on an applied row still gets
it), but only when the row names no session or names at least one *visible* one
(`sharedApplicationNumber`): a number held only for a hidden session is never offered to a visible
one (#636), and the save's `withSharedNumber` applies the same rule. Only the visible exams are mapped: a hidden exam has no key in either map, and a hidden
`exam` row's records are not read at all. An absent `applications` key is Not recorded.

**Exam Application save (#637, JEE Mains sessions #638).** `POST /api/school/[udise]/exam-data/applications`
(`recordExamApplication` in `src/lib/exam-application-save.ts`) turns one save intent
(`{ studentId, examId, status, applicationNumber?, reason? }`; `examId` is the NVS Exam id, never a
row id) into **at most one** DB Service call and answers `{ student: { id, applications,
sharedNumbers } }` read fresh (`loadStudentApplications`). Order after the gate: 400 malformed body →
404 exam not a visible NVS Exam of the year → 404 Student not a listed Student of this School
(`loadListedStudents`, the read route's rule) → 409 `not_open` unless `hasOpened(exam, today)` (so an opened
exam stays recordable however long ago it closed, in or out of To record) → 422 (Applied without a
number, number over 255 characters once trimmed, reason over 1000; limits and `storedText` trimming
live in the rules module; for a JEE Mains session the missing-number 422 is decided only after the
row is read, see below). Then one `withTransaction` holding
`pg_advisory_xact_lock(hashtextextended('nvs_exam_data:<studentId>', 0))` (the JEE form's lock shape)
reads **all** the Student's rows on the transaction's client (any exam, any year; no password
column), resolves the target row (`examRecordTargetRow`: the 2027 rows of the exam, oldest `applied`
else oldest) and writes: Applied → POST `{student_id, exam_id, exam_year: 2027, application_status:
"applied", application_number}` or PATCH `{application_status: "applied", application_number}`; Not
applied → POST `{…, application_status: "not_applied", not_applied_reason}` or PATCH
`{application_status: "not_applied", not_applied_reason}` (the reason is always sent, null for
none, so blanking it clears it); Not recorded → DELETE, or nothing with no row. A save equal to
what is stored makes no call. Before an Applied write the number must not be on any **other** row of
the Student (trimmed, case-insensitive; other exams, hidden NVS Exams, other years): 409
`duplicate_application_number` with `usedFor` = that row's `exam.name`, plus ` Session N` when the
row is applied for exactly one session and the year when it is not 2027; no DB Service call. Every
call carries `history_source: "nvs_exam_data"` and the actor's email (body fields; query string on
DELETE). The calls go through the plaintext-free client functions
(`createExamRecordWithoutPlaintext` / `patchExamRecordWithoutPlaintext`, which now also send
`application_status` and `not_applied_reason`; `application_number` is optional on create for a
`not_applied` row) and `deleteExamRecord`, so a response body is never read. A DB Service refusal
or failure is a 502 (transaction rolled back, nothing assumed saved; the browser reloads that
Student's entry); a Postgres failure is a 500. Both log the error message only.

**JEE Mains sessions on one shared row (#638).** An NVS Exam with a session `s` writes the same
target row through `sessionCall` (PRD §5, second write table). `A` = `sessions_applied` of an
`applied` row (a `not_applied` row has none), `M` = `session_not_applied`. Applied: `A' = A ∪ {s}`,
`M' = M − s`; Not applied: `A' = A − s`, `M' = M + {s: {reason}}`; Not recorded: `A' = A − s`,
`M' = M − s`. Then exactly one call:

| Result | Call |
|---|---|
| No row, Applied | POST `{student_id, exam_id, exam_year: 2027, application_status: "applied", application_number, sessions_applied: [s]}` |
| No row, Not applied | POST `{…, application_status: "not_applied", session_not_applied: {s: {reason}}}` (no `not_applied_reason`) |
| No row, Not recorded | nothing |
| `A'` not empty | PATCH `{application_status: "applied", sessions_applied: A', session_not_applied: M' or null}`, plus `application_number` only when the intent is Applied |
| `A'` empty, `M'` not empty | PATCH `{application_status: "not_applied", session_not_applied: M'}` (the DB Service clears number and sessions) |
| `A'` and `M'` empty | DELETE |
| Guard: `applied` row with no `sessions_applied`, Not applied or Not recorded | PATCH `{session_not_applied: M' or null}` only: never flipped or deleted here |

`M'` is built through `appliedSessionKeys`, so a PATCH never names a session on both sides. A save
equal to what is stored makes no call, which includes Not recorded for a session with no entry
(clearing one session leaves the other untouched). The row holds one number: Applied may omit
`applicationNumber` and then uses the `applied` row's number (`withSharedNumber`); with none
anywhere it is a 422, returned from inside the transaction. A number sent for one session replaces
the row's, so both sessions show it. The duplicate check still looks only at the Student's *other*
rows, so the sibling session's number is never refused. On the tab, choosing Applied when
`sharedNumbers[examId]` is set sends `{ status: "applied" }` at once (no number, no draft); the
answer shows the number in the editable input.

**Exam Data list: filters, paging and download (#639).** All in the browser, from the response the
tab already loaded plus the drafts held by `useExamRecording`: no request and no server export
route. The rules are in the client-safe `src/lib/nvs-exam-rules.ts`: `examListStatus` (a draft is
Not recorded, whatever is saved), `filterExamStudents` (status AND Exam Preparing For AND search;
search is a trimmed, case-insensitive substring of name, Student ID or APAAR ID; `not_set` matches
a Student with no stream; `EXAM_DRAFTS_ONLY` as the status lists only the drafts) and
`examStatusFilterCounts` (each status button's count, over the Students the other two filters
leave). `downloadExamData` (`src/lib/exam-data-export.ts`) builds the `.xlsx` from the same
`filterExamStudents` call as the table, so the file holds every matching Student (not only the 25
on screen): nine text columns (`Student Name`, `Student ID`, `APAAR ID`, `Category`, `Gender`,
`Exam Preparing For`, `Status`, `Application number`, `Reason not applied`), the number only for
Applied, the reason only for Not applied, neither for a draft. It reuses the Test Attendance
writer (`testAttendanceWorkbook`, `excelSheetName`) and `saveBlob`; the file is
`exam-data-<udise>-<exam slug>.xlsx`. The file carries application numbers, which the viewer
already sees on the tab; no password column is read anywhere on this path.

**One visible-School predicate.** `findVisibleSchool` (`src/lib/school-lookup.ts`) resolves a School
by UDISE or code as the School page does — the historical JNV set plus any School linked to an active
centre. A route that filters on `af_school_category = 'JNV'` alone 404s for the centre Schools whose
page opens fine, which is what left the old `% Docs` on "—" for them (#338). The School-scoped
document-status route uses it.

## 2. DB Service (Elixir/Phoenix) — proxied writes
External HTTP API. **Student, batch, quiz-session, document and alumni writes go here**, never direct to Postgres. Alumni history (`alumni_journey`) is written only through `POST /alumni/:id/journey` and read from Postgres. The alumni form's contact edit goes through `PATCH /user/:id` (only `phone`, `whatsapp_phone`, `email`).
```ts
const res = await fetch(`${process.env.DB_SERVICE_URL}/student/${id}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.DB_SERVICE_TOKEN}` },
  body: JSON.stringify(fields),
});
if (!res.ok) { const text = await res.text(); /* surface upstream error */ }
```
- Pattern lives in routes like `src/app/api/student/[id]/route.ts`, `src/app/api/batches/[id]/route.ts`.
- Multi-entity updates (e.g. student fields + grade + batch enrollment) issue **separate** DB Service calls and accumulate per-call `errors`/`warnings` — partial success returns `{ ...results, warnings }`.
- The Service owns the canonical write validations for the shared schema; the repo is separate (`/Users/deepanshmathur/Documents/AF/db-service`), including its migrations.
- **`/student-exam-record` (exam registrations, #434):** `POST` doubles as an upsert keyed on
  (`student_id`, `application_number`) — *not* on the exam — so posting a number the Student
  already has on another exam would move that row. The LMS therefore tracks record ids,
  `PATCH`es by id, deletes removals before writing, and refuses a number already stored
  against another of that Student's exams. `application_number` is required by the Service's
  changeset. `sessions_applied` (integer array, stored sorted and deduped, `[]` → NULL) comes
  from the db-service `feat/student-exam-record-sessions-applied` branch and must be deployed
  before the LMS Exams tab. Since db-service#915 a row is `applied` or `not_applied`: the client
  sends `application_status` and `session_not_applied` only when the caller sets them (the
  plaintext-free bodies name both keys), and the Exams tab and JEE form send them on a session
  change or a not-applied → applied flip (§1, slice #633).
- **`/exam_occurrence` (NVS Exam registration windows, #613):** written only by the
  `/admin/nvs-exams` routes through `src/lib/db-service-exam-occurrences.ts`: `POST` creates an
  occurrence (Add exam, when none exists for the exam, 2027 and session) and answers its id;
  `PATCH /exam_occurrence/:id` sends only the date keys given, `YYYY-MM-DD` or null. Underscore
  path, unlike `/student-exam-record`. The DB Service refuses Closes before Opens and a duplicate
  exam + year + session (422); the LMS checks both first, so a 422 reaches an Admin only as a 502.
  Reads of the table go through Postgres (§1, `lms_nvs_exam_config`).

## 3. BigQuery — quiz analytics reads (read-only)
`src/lib/bigquery.ts`, lazy singleton `getBigQueryClient()`. Credentials via `GOOGLE_SERVICE_ACCOUNT_JSON` (string) or `GOOGLE_APPLICATION_CREDENTIALS` (file). Used by `/api/quiz-analytics/*`, and by the NVS Test Attendance tab's attendance read (§6). Read-only; uses `CURRENT_ACADEMIC_YEAR` from constants.
- **Student key — always `enrollment_user_id`:** count, group, filter and join students on `enrollment_user_id`, never on `fk_student_id` / `pk_student_id`. Those are NULL for a student who has only an APAAR ID (most of them JNV NVS; in AY 2026-27, 2,185 of 279,229 `dim_student` rows), and `COUNT(DISTINCT …)` skips NULLs. `dim_student.enrollment_user_id` is never NULL. Until 14 Oct 2026, `getBatchOverviewData` counted takers by `fk_student_id` and enrolment by `pk_student_id`, and `getCumulativeALData` filtered `fk_student_id IS NOT NULL` and joined `dim_student` on `pk_student_id`. At JNV Barabanki, Grade 12 showed 8 enrolled against 75. Both now key on `enrollment_user_id`. `CumulativeALRow.student_id` now holds the `enrollment_user_id` as a row key, not the business Student ID. `getStudentQuestionLevelData` and `getStudentTimeSpentData` already used `enrollment_user_id`.
- **NVS batch overview:** when the program is JNV NVS (`isNvsProgram()` in `src/lib/constants.ts` — the one client-safe place that compares the label), `getBatchOverviewData`'s test-list query adds the static literal `AND test_purpose = 'system_wide_mandated'`. Enrollment counts, params, and the response shape don't change. On the client, `usePerformanceFilters` exposes `isNvs`; `BatchOverview` then lists every returned test (no Chapter/Full split, no subject/test-grade filters) and uses the empty state "No system-wide mandated tests yet for this grade/stream". A single-program school's program is derived from the grades response (never written to the URL), so the first overview render is already scoped (#352, #392).
- **Batch-overview stream options (PR #376):** `getBatchOverviewData`'s enrolment query (`GROUP BY student_stream`) doesn't filter by stream, so the returned `streams` always lists every stream at the School and grade. The Performance Stream filter therefore keeps all its options after one is picked. `summariseEnrolment` applies the selected stream to `totalEnrolled` and `enrolledByStream` in JS, with the same `LOWER(stream) = @stream` semantics as before; the test-list query still filters by stream.
- **NVS Student Results:** `StudentResultsTable` hides the AL and On Track columns when `isNvsProgram(program)` is true, exactly as it does for Advanced tests (`showALColumns`). Its header cells are built as one list, and the expanded row's `colSpan` is `headerCells.length`. So to add a column, add it to that list (#353).
- **Student Results row identity:** `StudentResultsTable` identifies each row by `studentKey()`: `enrollment_user_id`, or `student_name` only when the id is null (with `id:` / `name:` prefixes, so the two never collide). The row `key`, the expanded-row state and the rank map all use it. Sorting and display still use the name. Two Students with the same name in one test are common in large Schools, so never key a Student on the name.
- **NVS Performance filters:** for JNV NVS, `effectiveSelection()` in `src/components/performance/usePerformanceFilters.ts` forces the effective `testCategory="full"`, `fullTestView="per_test"`, and no subject/testGrade, so the overview never gets a subject or test grade and Student support (the Cumulative view) never renders. `PerformanceFilterBar` gets `isNvs` and renders only Grade and Stream. The raw selection and URL are left as they are: `?view=cumulative&category=chapter&subject=…&testGrade=…` is ignored on NVS, not rewritten.
- **Performance filter history (#392):** `usePerformanceFilters` reads every raw selection (program, grade, stream, subject, testGrade, category, view, session) from the URL on each render, so Back/Forward rehydrates the mounted tab in place. Deliberate choices `router.push` one entry each with `scroll: false`, carrying their resets atomically (Program clears grade/session/stream/subject/testGrade; Grade clears session/stream/subject/testGrade; Category clears testGrade, and subject when leaving Chapter). Reselecting is a no-op. Automatic Grade reconciliation uses `replace`. Patches compose against the latest *intended* query, but navigations go to the router one at a time (the App Router drops a pending navigation when another starts, which would lose a history entry); any other URL landing is Back/Forward and discards the queue. Grades and `BatchOverview` responses are keyed to their request, so obsolete success/failure/option publications are inert. Report open/close: see #393 below.
- **Performance report history (#393):** opening a report pushes `session` (one step, `scroll: false`); `TestDeepDiveView` is keyed by session, so a new report starts fresh and nameless until its own data names it. "Back to overview" calls `router.back()` only when the hook's transient trail (in `usePerformanceUrl`, in memory per mount) proves the current entry was pushed by the tab directly on top of its own overview (same query without `session`). The trail follows Back/Forward by matching exactly one neighbouring entry's URL; an ambiguous or unrelated URL, a replace of the entry, a reload, a direct link or a remount leaves nothing proven, and then the in-page Back replaces away only `session`. No storage. `SchoolTabs` derives the visible tab from `?tab=` (absent/invalid → `defaultTab` if visible, else the first tab), so history to `tab=performance` remounts Performance from its URL. A tab click synchronously uses native `history.replaceState`, preserving every unrelated query parameter and the hash before its content mounts; this prevents a fast automatic Grade replace from erasing `tab=performance`. Performance loading frames keep the previous settled height only while data reloads, then release it to the new content's natural height or the minimum needed to keep the current non-zero scroll valid. Scrolling upward can only shrink that floor, while downward scrolling cannot grow it; stale interactive content is never kept on screen. On report-to-overview transitions, if the shorter natural overview is entirely above the current viewport, the frame releases the report height and scrolls only as far as the last viewport that intersects the overview. Normal filter/history transitions and report exits that already overlap the viewport keep their scroll position.
- **Deep-dive response ownership (#393):** `TestDeepDive` aborts an obsolete request and also marks its lifecycle inactive, so a fetch implementation that resolves or rejects after abort cannot publish stale report data, errors, loading state, or the report-name callback over the current session.
- **Student support (Teacher View v2, #324; physical centres only):** `src/lib/student-support.ts` replaces the Cumulative AL table (`CumulativeALTable` and the `cumulative-als` route are gone; `getCumulativeALData` and `CumulativeALRow` remain as the Score journey's per-test source). Sources: `dim_student` (`academic_level` = Mode AL, `predicted_academic_level` from etl-next #198/#204 (`predicted_jee_percentile` is not read), current year, enrolled), `dim_test_cutoffs`, `fact_student_test_results_overall` (test history, rank among everyone at the School + grade + program who sat, including leavers), and `fact_student_test_results_question_level` (pruned by the student's `hashed_session_id`s) joined to etl-next `bridge_question_chapter` (question → live new-CMS chapter; old-CMS questions via per-question tags, untagged ones dropped). Topics: `bridge_question_topic` + `dim_topic` for new-CMS questions and `curriculum.legacy_question_topic_tags` for old-CMS ones; the tag for the test's exam (JM-/JA-/NE-) wins, then primary / most confident. Each student sees only their own exam stream's tests (no stream = engineering). Retests: a session the creator flagged as a retest (session `meta_data.is_retest`, read live from Postgres by `getRetestSessionIds` in `src/lib/quiz-session-retests.ts`) is a Retest column for everyone in it, including a student who sat only the retest (programs treat them as absent from the original; the warehouse AL uses the same flag via `dim_session.session_is_retest`). A student's own repeat of a test name (`studentRetests`) is also a retest for that student; a column with no flag is marked Retest only when every sitting in it is one. Retest columns are greyed, struck through and tagged "Retest · not in AL", with a note above the table. Latest AL, the score graph and the ▲/▼ change skip the student's retests; the graph and the change also skip sittings with no level (Not Eligible, e.g. State CET / Advanced), and the change is score % minus the student's previous counted sitting of the same `test_course` (`sittingChanges`, shared by the journey row and the report's history so they agree). Listed sessions (`listedSessions`): the per-test columns and the report's test history show only sessions dated on or after 1 April of `CURRENT_ACADEMIC_YEAR` (the fact table tags some earlier-year sittings with the current year) sat by ≥ 20% of the session's cohort (everyone who sat an in-year test of the same test stream; everyone for a stream-less test) or, in the report, by the student; a student's own in-year sittings always count for their Latest AL, graph and change. MCP's `redact` drops `category` from both views. PYQ links come from Postgres `resource`/`resource_chapter`. Views are cached 15 min per server instance (`src/lib/ttl-cache.ts`), cutoffs and PYQ links 1 h. Rules live in `student-support-rules.ts`.
- **Reads of one session name its partition:** `fact_student_test_results_overall` and `_question_level` are range-partitioned on `hashed_session_id`, so a read that filters on `session_id` alone scans the whole table (160 MB to 3.3 GB billed, against 10 to 430 MB with the partition). Every read of one session in `bigquery.ts` and `question-analytics.ts` adds `SESSION_PARTITION` (`bigquery.ts`) **beside** `session_id = @sessionId`, never instead of it: sessions share partitions. The formula is the quiz ETL's; every row of both tables matched it on 15 Dec 2026.
- **Performance reads by School name its partitions:** `schoolPartitionSql` (`src/lib/school-partitions.ts`) looks the School's sessions up in etl-next's `fact_school_test_session` (one lookup per School, kept a minute) and returns an `AND hashed_session_id IN UNNEST(@partitions)` clause for the overall fact. Used by batch overview, cumulative AL, subject marks and the student report's tests. It narrows the scan only; each read keeps its own filters. The programs and grades lists come straight from the same lookup (`schoolSessions`), with no read of the fact. **When the list is older than the fact (`__TABLES__.last_modified_time`) or the lookup fails, every one of these reads the whole fact**, so a list that is behind never hides a test; a new one can show up to a minute late (the cached lookup). dbt usually rebuilds the list 7 seconds after the fact, but it was behind for 2.8 hours of the 14 days to 15 Dec 2026 (manual updates, full refreshes). Not narrowed: `nvs-performance-warehouse.ts`'s year read by School and `test_id`.
- **NVS Time Spent (#357):** `getStudentTimeSpentData()` reads `MAX(total_time_spent)` (INT64 seconds) from `fact_student_test_results_overall`, grouped by `enrollment_user_id` + `LOWER(section)`. Its filters are the same as `getStudentQuestionLevelData` (udise, student grade, session, current year, optional program/stream, `enrollment_user_id IS NOT NULL`). It returns `Map<id, { overall, bySection }>`. The `test-deep-dive` route calls it for every program (since the Performance v2 branch; NVS only before), in parallel with the DynamoDB read, and merges `time_spent_seconds` onto each student (overall) and each subject score (`subject.toLowerCase()`). Unmatched students get null. If the lookup fails, the route logs only the error message and returns the deep dive with null times; DynamoDB failures still return 500/404. `StudentResultsTable` shows a sortable "Time Spent (min)" column after Attempt Rate (`Math.round(s/60)` or "—", nulls last in both directions), a subject-row time cell, and a blank chapter cell. Non-NVS payloads have no time fields.

- **Chapter-test report (physical centres, lms-chapter-reports):** opening a single-chapter test (`test_format = chapter_test`) from the Chapter tests overview (`category=chapter`, not JNV NVS; `deepDiveReport` in `PerformanceTab.tsx` picks the report) renders `ChapterTestReport` instead of the general stats and analysis; Student Results and the combined reports are kept.
  - **Which report:** the card passes its `test_format` through `onTestClick`, so combined chapter tests and homework open the general report directly. A report reached by URL has no format yet: the chapter report loads and shows its `fallback` (the general report) when the session is not a `chapter_test`. Any load error (including 404 "no results") also shows the fallback, never a bare error.
  - **Data:** `GET /api/quiz-analytics/[udise]/chapter-test-report` (`getChapterTestReport` in `src/lib/question-analytics.ts`; also the full-test report's data, so JNV NVS is allowed here: `authorizeChapterReportRead(…, { allowNvs: true })`). It reads:
    - per-question stats from the question-level fact, **filtered on its partition column** `hashed_session_id = MOD(ABS(FARM_FINGERPRINT(@sessionId)), 4000) + 1` (10 MB instead of 2.4 GB);
    - topics from `bridge_question_topic` + `dim_topic` (a question with several topics counts under each);
    - overview and gender split from `fact_student_test_results_overall` (section `overall`, submitted only; class figures are combined from unrounded slices, accuracy weighted by `COUNT(accuracy)` since a student who attempted nothing has none);
    - **one cohort for every number (Pritam, 8 Dec 2026):** `testCohort(program)` in `bigquery.ts` counts everyone who submitted, except that at a physical centre a JEE (`engineering`) test drops NEET students and vice versa, a student's stream read as an exam stream (`examStream` in `student-support-rules.ts`, `examStreamSql` in SQL: pcm / engg = JEE, pcb / med = NEET; 11 Dec 2026); null / pcmb / other streams count, case ignored; JNV NVS counts everyone. Per student in JS: `inTestCohort` (`levelMovement`, and the Score journey's per-test results, so a no-stream or pcmb student keeps a NEET test and NVS keeps CA / CLAT tests; the journey line and levels still follow the student's own exam stream). The overview, gender split, per-question stats, comparison rows, the overview card (`appeared_count` and its averages) and Academic Levels all use it. "X of Y appeared": X = those students; Y = enrolled at the School + grade less the other JEE/NEET stream (`crossOverStream` in `constants.ts`, also used by `BatchOverview.enrolledFor`);
    - enrolled from `dim_student` (`getEnrolledForTest`);
    - other Schools on the same `cms_test_id` (`getSchoolComparison`): same grade, same stream filter, same cohort, and programs of the same model as this School's (CoEs with CoEs, Nodals with Nodals, `comparisonPrograms`); any other program gets no comparison. A student counts once, on their first sitting (`QUALIFY ROW_NUMBER()` by student + section). This School's rows read only the report's session, and its overall row is replaced by the overview cohort (marks included);
    - chapter and priority from `dim_test` → `dim_chapter`.
  - **Aggregation** (by topic and difficulty; rankings) is pure and client-safe in `src/lib/question-aggregates.ts`, meant for reuse by Teacher View v2 (#324).
  - **Question content** comes from the CMS, never from Postgres: `GET /api/quiz-analytics/[udise]/question-content?grade&sessionId&program&stream&questionId` looks the CMS test up from the session server-side (`getSessionCmsTest`), then fetches `/api/service/test` with `CMS_SERVICE_TOKEN` and returns one question. `QuestionContentView` sanitises it with DOMPurify and renders the maths with KaTeX.
  - **PDFs:** `GET /api/quiz-analytics/[udise]/test-pdf` serves the paper and answer key through `serveCmsTestPdf` (`src/lib/cms-test-pdf.ts`, shared with `/api/cms/test-pdf`).
  - **Gating:** both content routes are gated on Performance access to the School, not quiz-session access.
- **Test cards (Performance v2, `feat/perf-v2-full-test-questions`):** every test on the overview, chapter or full, physical centre or JNV NVS, is one `TestCard` (newest first, Latest badge):
  - title: "code – chapter · subject" for a chapter test (plus exam badge and priority), else "name · exam"; meta "Grade N · date";
  - Appeared "X of Y" (X = `appeared_count`, the `testCohort` students; Y as in the report), Avg score (marks / max), Avg accuracy, Avg attempt rate;
  - full tests and NVS have tiles above (Tests Conducted, Avg Appeared = mean `appeared_count`, Total Enrolled); chapter tests don't.
  - `getBatchOverviewData` adds per-test `avg_attempt_rate` / `avg_accuracy` / `avg_score` / `avg_marks` / `max_marks` over the cohort, `cms_test_id` and `exam` (test_course).
  - The batch-overview route adds `chapter` for new-CMS chapter tests from `dim_test` → `dim_chapter` (`getCmsTestChapters`). A failed lookup leaves the cards on the test name. Old-CMS tests (combined chapter tests still are, e.g. 2026-10-18) have no chapter.

- **Full-test report (Performance v2):** a full test (and every JNV NVS mandated test) opens `full-report/FullTestReport.tsx`, four tabs, each mounted on first open:
  - Class Performance: the general deep dive (`TestDeepDive`), Time Spent for every program;
  - Academic Levels: `lib/level-movement.ts` over the Score journey (`/student-support?…&sessionId=`; the route reads the session's `test_grade` via `getSessionTestGrade`), its own fetch. Levels are the warehouse's per-test AL: M1–M3 / B1–B3, CA `Cf1` / Not Qualified, CLAT `L1` / Not Qualified; CET, CUET and NDA have none. Each student is compared with their own previous non-retest test;
  - Questions to Revise and Comparison share one `chapter-test-report` fetch. Revision lists come from `lib/revision-insights.ts`. Comparison is hidden for JNV NVS (500+ JNVs per test). NVS tests are old-CMS: no question text, no priority; difficulty codes 1/2/3 read as easy/medium/hard for every program.

## 4. DynamoDB — performance dashboard reads (read-only)
`src/lib/dynamodb.ts`, lazy singleton via `@aws-sdk/lib-dynamodb` `DynamoDBDocumentClient`. Holds test deep-dive reports keyed by school student identifiers (cross-referenced against Postgres rosters). Read-only.

## 5. S3 — document files
`src/lib/s3.ts` (`@aws-sdk/client-s3` + presigner). Student document uploads/reads via presigned URLs; bucket shared with prod (`S3_DOCS_*`). Document **metadata** writes still proxy through the DB Service.

## 6. NVS Test Attendance reads (Postgres + BigQuery, #517)
`src/lib/test-set-list.ts`, `getNvsTestSets()` → `{label, quizIds}[]` oldest month first; it throws when the `session` read fails. Monthly Tests come from the Postgres `session` table (#517, ADR 0014, superseding ADR 0012's Firestore read; the 5-minute cache and `google-auth-library` are gone). A Paper belongs to an NVS Monthly Test when its `session` row has `meta_data->>'test_purpose' = 'system_wide_mandated'`, `meta_data->>'group' = 'EnableStudents'`, `meta_data->>'grade'` in `11` or `12`, `is_active = true`, a non-blank `platform_id`, and `start_time` (IST wall clock) inside `CURRENT_ACADEMIC_YEAR` (1 Apr inclusive to next 1 Apr exclusive, from `academicYearBounds()`). Papers are grouped by the IST calendar month they start in (`YYYY-MM`), and the Monthly Test is named after that month (e.g. `"September"`). Nothing else knows the rule, so a future PMU calendar can still replace this module behind the same function.
- **Paper windows** (`src/lib/test-attendance-papers.ts`, `readPaperWindows(quizIds)`): Postgres `session` rows matched on `platform_id = ANY($1::text[])`. `start_time`/`end_time` hold IST wall clock: they're read as `::text` and converted with `dbIstTimestampToUtcIso`, never `new Date()`. An unreadable time is null. For several rows with one quiz id, the switched-on rows (`is_active IS NOT FALSE`, as the quiz-session list reads it) give the earliest opening, the latest closing and the grade (`meta_data->>'grade'`). The rules (`openedMonthlyTests` in `test-attendance-rules.ts`) skip a switched-off Paper, a quiz id with no row and a Paper missing either time.
- Production check, 20 Nov 2026 (read-only): the `session` rule finds exactly the switched-on NVS Papers of the former Firestore list in every month (July 7, August 7, September 14, October 14, November 18 = 60; August's 7 Grade 11 Papers are switched off, so August is Grade 12-only). Without `group = 'EnableStudents'` it returns every state's sessions; without the academic-year date bound it also returns 51 switched-on mandated NVS sessions from Sep 2025 to Jan 2026.
- **Attendance read** (`src/lib/test-attendance-warehouse.ts`, `readPaperAttendance(quizIds, userIds)`, #523): BigQuery `production_dbt_final.fact_student_test_attendance`, parameterised (`IN UNNEST(@quizIds)` / `@userIds`, both typed `STRING`). Only `attendance_status = 'Present'` rows (the Student opened the Paper). Keyed on `enrollment_user_id` = LMS user id, with `CAST(… AS STRING)` on both sides because the column's type isn't pinned (INT64 in etl-next's dbt catalog). `GROUP BY` user and quiz gives one row per Student and Paper, `submitted = LOGICAL_OR(has_submitted)`; an all-empty `has_submitted` comes back null and the rules count it as not submitted. `has_submitted` exists in production only after etl-next#238 ships; until then this read fails and the tab shows its error panel. The loader asks only about the listed Students and the usable Papers of opened Monthly Tests (`attendanceQuizIds`), and skips the read when either list is empty.
- **Last refreshed + 60-second cache** (`readSchoolAttendance(schoolId, quizIds, userIds)` in `test-attendance-warehouse.ts`, #526): alongside the attendance read, "last refreshed" is the attendance table's rebuild time from dataset table metadata — `TIMESTAMP_MILLIS(last_modified_time)` from `production_dbt_final.__TABLES__` where `table_id = 'fact_student_test_attendance'`, as PMU Live Tracking reads it (checked with the LMS service account 18 Nov 2026) — never the LMS fetch time. Both are cached together for 60 seconds (`ttlCache`, in process, at most 500 entries; a failed attendance read is not kept), keyed on the School plus a SHA-256 digest of the sorted, de-duplicated quiz ids and user ids asked about: a Student added to the roster or a Paper added to the list is read at once, never shown as not opened from an older entry, and the same ids in another order hit the cache. A failed or empty last-refreshed lookup is logged (message only) and returned as `lastRefreshed: null` ("unknown" on the tab); every other source failure is still a 500. The response is `{ monthlyTests, students, lastRefreshed, serverTime }`, with `serverTime` the time this response was built even on a cache hit.
- **Joining dates** (`readNvsJoiningDates` in `src/lib/test-attendance.ts`, #524): one extra parameterised Postgres read over the listed Students' user ids (`er.user_id = ANY($1::bigint[])`): their `enrollment_record` batch rows, current or ended, in JNV NVS batches (`batch.program_id = PMU_PROGRAM_ID`) for `CURRENT_ACADEMIC_YEAR`, the earliest `start_date` per Student taken in SQL (`to_char(MIN(er.start_date), 'YYYY-MM-DD') … GROUP BY er.user_id`, DateStyle-proof), so a later move between NVS batches never drops earlier Monthly Tests. The shared roster projection (`STUDENT_COLUMNS`) is not touched, and the joining date is never sent to the browser. A failed read throws → 500.
- **Loader** (`loadTestAttendance` in `src/lib/test-attendance.ts`; shapes in `src/types/test-attendance.ts`): the single entry point for the read route (#530 Download has no route: the browser turns the loaded response into one Excel sheet with `testAttendanceSheet` / `downloadTestAttendance` in `src/lib/test-attendance-export.ts`, so the file holds the rows on screen, never newer data). It reads the roster once (then the joining dates) and the Monthly Tests + `session` windows in parallel, then the attendance, and hands them plus "now" to `testAttendanceFrom` (rules module). Each Student gets `attendance: {[monthlyTestKey]: "not_opened" | "opened" | "submitted"}` for every Monthly Test they are counted for — their grade is one of its grades and they joined on or before the IST calendar day it closes (joining on the closing day counts; no joining date = counted) — and nothing for the others, so they drop out of every "y" and list for it. Any Paper of the Monthly Test counts, whatever its grade. The browser turns marks into statuses, tiles and the month list with the same module (`attendanceStatus`, `monthTiles`, `monthStudents`).
- If the Monthly Tests read, the `session` read, the roster or the attendance read fails, `loadTestAttendance` throws and the route answers 500. The tab shows its error panel, never zeros. On the e2e server (`GOOGLE_SERVICE_ACCOUNT_JSON=" "`), BigQuery is unavailable; because the e2e Postgres has no matching NVS mandated sessions, the attendance read skips BigQuery and the tab shows "No Monthly Tests yet".
- **Pre-launch data check** (`npm run test-attendance:check [-- --env-path=<file>]`, #531; release gate for #517): `scripts/check-test-attendance.ts` wires read-only sources into `runTestAttendanceCheck` / `formatCheckReport` (`src/lib/test-attendance-check.ts`, pure, unit-tested with stub sources). For every closed Monthly Test across all `af_school_category = 'JNV'` Schools it compares the Students `loadTestAttendance` marks `submitted` with the Students who have `has_quiz_ended = TRUE` in `fact_student_test_results_overall` for one of its Papers (`test_id` = quiz id; `session_id` there is not the quiz id), using `openedMonthlyTests` (rules) for the Papers. Each School is read once, through `loadSchoolTestAttendance` (the loader the routes use, plus each listed Student's raw Exam Preparing For and whether they have a joining date, from the same roster read; `loadTestAttendance` drops those fields, so they never reach the tab's response). Schools are read 4 at a time; the first failure stops the run. Prints per test: counted, both sides, both difference lists (LMS user ids only) and results from Students the tab doesn't count (not compared); plus unrecognised Exam Preparing For values, listed Students with no joining date, and quiz ids whose `session` row is missing or lacks a grade or a time (switched-off Papers can no longer enter Monthly Tests under ADR 0014). Postgres runs with `PGOPTIONS=-c default_transaction_read_only=on`; no DB Service call. Any failed source (incl. the attendance read before etl-next#238) exits 1. Runs under jiti with `JITI_ALIAS` for `@/` (no other script imports `@/` modules; `--env-file` is taken by Node, hence `--env-path`). Default env file `.env.production`; shell variables win. 24 Nov 2026 production run: 875 NVS Schools, 77,475 listed Students; July 38,629 counted / 31,208 submitted on the tab / 31,206 with a submitted result / 2 tab-only / 0 result-only; August 38,801 / 33,156 / 33,147 / 9 / 0; September 74,820 / 63,336 / 63,333 / 3 / 0; October 77,075 / 63,789 / 63,779 / 10 / 0; 60 quiz ids, every one with a `session` row; 0 unrecognised Exam Preparing For; 0 without a joining date.
- **NVS Performance Paper catalogue** (#553 slice #582, ADR 0014/0015): `readNvsPapers()` in `src/lib/test-set-list.ts` returns every session of the year's Papers under the same rule — one shared `FROM session … ORDER BY start_time, platform_id` fragment and parameter list (`monthlyTestPapersSql()`) that `getNvsTestSets()` also uses — as `{quizId, sessionId, sessionKey, name, grade, month, opensAt, closesAt}` (`sessionId` = `session.id`; `sessionKey` = `session.session_id`, the key the combined-report routes and the warehouse `session_id` use, added in #586; times IST → UTC ISO). The pure client-safe `src/lib/nvs-paper-series.ts` owns the Paper Series name rule (`NVS G<grade> <label> <Month> Test`, whitespace-tolerant, fixed label list; anything else is its own series keyed `session <id>`) and builds the catalogue (`buildPaperCatalogue`: same month + grade + label = one Paper, earliest opening/latest closing), `previousSitting` and `countedOnceAttempt` (submitted attempt; else the later session's). Shapes in `src/types/nvs-performance.ts`. Production check, 30 Nov 2026 (read-only): 60 sessions → 59 Papers in 18 Paper Series, none unread; Oct G12 JEE (sessions 20797 + 20825) is the one merged Paper; G12 NDA skipped October; the CUET Commerce label is stored as "CUET Commerece" (both spellings map to one series) and CUET Engineering carries trailing spaces.
- **NVS Performance year read** (#553 slice #583, ADR 0016: BigQuery only, no DynamoDB): `GET /api/school/[udise]/nvs-performance` → `loadNvsPerformance` (`src/lib/nvs-performance.ts`, server-only), passing canonical `auth.school.udise_code?.trim() || udise` as `udise`. It reads the Paper catalogue (`readNvsPapers` + `buildPaperCatalogue`), the School roster narrowed to the Test Attendance list (`isTestAttendanceStudent`) with `readNvsJoiningDates`, and two BigQuery reads in `src/lib/nvs-performance-warehouse.ts`, both on `production_dbt_final.fact_student_test_results_overall`, parameterised and typed `STRING`: (1) the **year read** bound to `student_school_udise_code = @udise`, `student_program = @program` ("JNV NVS") and `CAST(test_id AS STRING) IN UNNEST(@quizIds)` (the year's quiz ids, `test_id` = `session.platform_id`), one row per student × quiz × section (`overall` and each subject; duplicates resolved by `QUALIFY` — finished, then more time — an ordering, not a filter) with `marks_scored`, `max_marks_possible`, `num_correct`, `num_wrong`, `num_partially_correct` (attempted = their sum), `total_questions`, `total_time_spent` (seconds), `has_quiz_ended`, and the warehouse name/grade/stream for a student not on the list; (2) the **results-available read**, which of the quiz ids have any JNV NVS row at any School (bound to program + quiz ids, deliberately not the School). Never: `SUBMITTED_ONLY` / `has_quiz_ended IS NOT FALSE`, `percentage` (floors negatives), `academic_year`. Each read has its own 60-second `ttlCache` (year: per udise + sorted quiz ids; available: per sorted quiz ids). No quiz ids → no BigQuery call. The pure client-safe `src/lib/nvs-performance-rules.ts` owns every number: `paperResultsFrom` (counted-once attempt per student × Paper), `papersWithStatus(papers, available, results, now)` (`results` / `no_attempts` / `closed_no_results` — closed more than 1 day before the loader's `now` with no result anywhere: omitted from By paper and never held, so no strip month, Attempted, Compare, Months held, last-3 sittings or charts, and its grade's students stay Absent — / `awaiting_results`), `enrolledByMonth` (the Test Attendance list + joining rule via `testAttendanceFrom`; months whose Papers have opened), and the client side — `monthsWithResults`, `defaultMonth`, `scopeLine`, `monthTiles` (Score = marks ÷ max, negatives kept, unknown/0 max left out; Accuracy = correct ÷ attempted; Attempt rate = attempted ÷ questions; mean over student × Paper rows; "of y" = enrolled ∪ students with a result that month), `percentText` (whole %, "−1%" with a minus sign, rounded −0 → "0%"), `durationText`. Response shape `NvsPerformanceResponse` in `src/types/nvs-performance.ts` (`papers` with status, `enrolled` per month × grade, `students`, `results`, `region`, `serverTime`). A failed read throws → 500 `{"error":"Failed to load NVS Performance"}`, logging the message only. The e2e server can't read the warehouse, so `e2e/tests/nvs-performance.spec.ts` answers the route in the browser (`e2e/helpers/nvs-performance-fixtures.ts`, hand-worked tile figures).
- **NVS Performance month detail** (#553 slice #585): `GET /api/school/[udise]/nvs-performance/months/[month]` → `loadNvsMonth` (`src/lib/nvs-performance.ts`), passing canonical `auth.school.udise_code?.trim() || udise`. Same gate as the year route; then a malformed month (not `YYYY-MM`) → 400 and a month with no Papers in the year's catalogue → 404 `{"error":"No Papers in this month"}`, both before any warehouse read. Three BigQuery reads in `nvs-performance-warehouse.ts`, each with its own 60-second `ttlCache`: (1) **chapter read** on `fact_student_test_results_chapter_level`, bound to `@udise`, `@program` ("JNV NVS") and the month's quiz ids (per student × quiz × section × `chapter_name`, deduplicated with `QUALIFY ROW_NUMBER() OVER (PARTITION BY enrollment_user_id, test_id, LOWER(TRIM(section)), LOWER(TRIM(chapter_name)) ORDER BY has_quiz_ended DESC NULLS LAST, marks_scored DESC NULLS LAST) = 1`: marks, max, correct + wrong + partial = attempted, `total_questions`, `has_quiz_ended`, `priority_engineering` / `priority_medical`); (3, slice #587) **chapter names read**, `SELECT DISTINCT` quiz × section × `chapter_name` on the same table bound only to `@program` and the quiz ids (all JNVs, names only, no student data; cache key = quiz-ids digest); (2) **question read** on `fact_student_test_results_question_level` (per student × quiz × `question_id`, deduplicated with `QUALIFY ROW_NUMBER() OVER (PARTITION BY enrollment_user_id, test_id, question_id ORDER BY has_quiz_ended DESC NULLS LAST, time_spent DESC NULLS LAST) = 1`: section, chapter, `question_position_index`, `is_answered`, `is_correct`, `time_spent`, `has_quiz_ended`). When the month contains a merged Paper (multiple sessions), `loadNvsMonth` also reads `readSchoolYearResults(udise, allQuizIds)` (sharing the year read's 60-second cache key) and passes `paperResultsFrom(monthPapers, yearRows)` as `countedResults` to `monthDetailFrom` so merged-paper attempt selection stays in sync with the year read. Same forbidden list as the year read; no `jee_priority` / `neet_priority`. Facts found on production, 30 Nov 2026: the chapter table has **no generic `priority` column** and the question table's `priority` is empty on every NVS paper, so chapter priority is the curriculum's High/Medium/Low `priority_engineering` / `priority_medical` (both sent; JEE vs NEET choice is the Paper page's); the chapter table's `time_spent` is always null, so a chapter's time is the sum of its questions' `time_spent`; CA, CLAT, NDA and CUET papers do have `chapter_name`s, but they are placeholders (one per section, two at most, named after the subject or the paper) with real `chapter_id`s; real Papers have ≥ 4 per section. So "a Paper with no chapter level" is `hasChapterLevel` (rules, slice #587): every section of the Paper (all its sessions) has ≤ 2 distinct chapter names over all JNV NVS students (the names read) — data-driven, no name list; the earlier `dim_chapter_curriculum` join is gone. Dry-run bytes: ~0.10 GB (chapter) + ~0.14 GB (question) per uncached load; the largest School's November was ~38k question rows server-side. The pure `monthDetailFrom` (rules) keeps only each student's counted-once attempt per Paper (`countedResults` when supplied, else `countedOnceAttempt` on `has_quiz_ended`), drops chapter rows of Papers with no chapter level (their questions get `chapter: null`), and returns `NvsMonthResponse` `{ month, chapters: [{userId, paperKey, subject, chapter, …NvsMeasures, chapterOrder (first question's number), priority: {engineering, medical}}], questions: [{paperKey, subject, chapter, questionNumber (position + 1), tookTest, correct, incorrect (answered, not fully correct — partial counts here), notAttempted}] }`. `byPaperRows` (rules) builds the By paper table from the year response plus this detail (`chapters: null` until it loads or when the Paper has no chapter level). `paperBreakdown` (rules, slice #587) builds a Paper's page Chapters to focus on and subjects → chapters → questions from the year response (subject averages from per-subject results) plus this detail (chapter averages, priority for JEE → engineering / NEET → medical, questions most incorrect first). The tab (`useMonthDetails`) fetches a month the first time it is shown (or a Paper's page needs it), keeps it for the tab's life, and offers Retry when it fails ("Couldn't load chapter results"). NVS downloads (slice #588 onward) have **no export route**: Excel files are built in the browser from this detail and the year response (`src/lib/nvs-performance-export.ts`), so the read routes' gate is the only gate.
- **NVS Performance Paper page** (#553 slice #586): no new route or read. `PaperPage` (`src/components/nvs-performance/`) is built from the year response: `paperHeader` (label, questions and maximum marks as most of the Paper's results carry them, months its Paper Series has results anywhere), `paperSittings` (the series' Papers with results at this School, newest first) and `paperTiles` (the month tiles' figures over the Paper's results only; Attempted a plain count; a merged Paper's students are already counted once by `paperResultsFrom`). The combined student reports card is the existing `CombinedReportPanel`, one per session of the Paper, keyed by `sessionKey` (`session.session_id`) and posting program "JNV NVS" + the Paper's grade, so it uses the existing `/api/quiz-analytics/[udise]/combined-reports` routes (gate on `performance`; the PMU session pin checks the session is JNV NVS only at the School). A session with no `session_id` gets no card. The e2e spec stubs those routes in the browser.
- **NVS Performance Students list** (#553 slice #589): no new route or read. Built from the year response by the rules: `monthStudentRows` (one row per student × Paper of the month in the Grade filter, plus an Absent row for each student on that month's `enrolled` lists with no result on those Papers — so absence follows the Test Attendance list + joining rule) and `paperStudentRows` (a Paper's results only, no Absent rows). Each row carries the row's Score / Accuracy / Attempt rate / time and the Paper's class average (mean Score over the Paper's results), Struggled (marks ≤ 0) and Under 90 Min (`timeSpent` < 5400 s; null time → no tag). Names, student IDs, grade and Exam preparing for come from the response's `students`.
- **NVS Performance Compare → Previous** (#553 slice #591, PF-B3): no new route or read. Rules (`nvs-performance-rules.ts`): `previousMonthTiles(data, month, grade)` = `monthTiles` of the latest month before `month` that has a Paper with results (status `results` or `no_attempts`) in the Grade filter — so a gap month is skipped and Grade 12 can compare with a different month than Grade 11 — or null; `previousPaperTiles(data, paperKey)` = `paperTiles` of the Paper's previous sitting via `previousSitting` (`nvs-paper-series.ts`) over the series' held sittings (a sitting nobody here opened still counts, with no figures), or null for the first sitting. `MonthTiles` / `PaperTiles` take `comparisons` (`TileComparison`: label + tiles, or label + reason) and render one line per ticked option; the main figures, By paper and the Students list never read the comparison.
- **NVS Performance Compare → All JNVs / JNVs in our region** (#553 slice #597, PF-B3 phase 3): the year route also returns `comparisons` (`NvsComparisons`: `papers` = per quiz id × scope `all` / `region` overall sums and counts — `sumScore`/`scoreStudentCount`, accuracy, attempt rate, time; `months` = per month × grade (null = both grades) × scope attempted and enrolled-or-attempted students) from the nightly etl-next summary tables in `avantifellows.production_dbt_analytics`: `fact_nvs_test_results_summary_overall` (section `overall` only) and `fact_nvs_test_results_summary_monthly` (avantifellows/etl-next#250). Reads `readComparisons` in `nvs-performance-warehouse.ts`: bound `@quizIds` (the year's) / `@months` (`YYYY-MM`, the catalogue's) and `@region` (the School's `school.region`; a null region binds NULL so only `all` rows return), cached 60 s per region and id set in one `cachedComparisons` cache (`SUMMARY_OVERALL_TABLE` / `SUMMARY_MONTHLY_TABLE`, literal column names inline). **A failed or missing summary read never fails the route** (owner's decision 30 Nov 2026, overriding the issue's "→ 500"): the loader logs the message only and returns `comparisons: null`; the tiles then say "<group>: Comparison not available yet". Rules: `comparisonMonthTiles(data, month, grade, scope)` pools over the same Papers as the tile (the month's Papers with results in the Grade filter, every session's quiz id) by adding sums and counts first, then dividing (never an average of School or Paper averages), plus Attempted = attempted ÷ enrolled-or-attempted from the monthly row of that grade (never added from per-Paper counts); `comparisonPaperTiles(data, paperKey, scope)` = that Paper's sessions, no Attempted. Both return null when `comparisons` is null, or for `region` when the School has none. `CompareControl` gains "All JNVs" and "JNVs in our region" (off by default; lines in Previous, All JNVs, region order via `monthComparisons` / `paperComparisons` in `MonthTiles.tsx`); a group's Attempted line is "89% attempted" on the whole school and absent on a Paper's page (both groups, PF-B2). Comparisons never change a tile, tag or count. Not yet checked against real data: the tables exist only after etl-next#250 merges.
- **NVS Performance Compare on the All year charts and Subjects weak again and again** (#553 slice #598, PF-F3, PF-G4): the summary read (`readSummaryPapers`) now reads every section of `fact_nvs_test_results_summary_overall`, not only `overall`: the overall rows stay `comparisons.papers`; each subject section becomes `comparisons.subjects` (`NvsComparisonSubject`: quiz id × scope × trimmed section name, `sumScore` / `scoreStudentCount`). Same binding, cache and "Comparison not available yet" fallback as above. Rules: `yearChartComparison(data, grade, paperFilter, scope)` pools over the same Papers as each School chart point (the filtered set's Papers with results that month) and keeps a figure only where the School has one, so the lines break together and are never zero-filled; `yearChartGist` counts months with both figures where the School is at or above, comparing the figures as shown (whole %, whole minutes); `weakSubjectComparison(data, rows, scope)` gives the group's pooled score for the same sitting and subject (matched case- and space-insensitively) under cells the School has a figure in. Neither changes a tag, verdict or count. The weak-subjects download (PF-G5) does not include group figures.
- **NVS Performance All year charts** (#553 slice #592, PF-A3, PF-A4, PF-F1, PF-F2, PF-F4): no new route or read; built from the year response. "All year" is the first choice on the period strip (`NvsPerformanceTab`, `YearPage`); the tab still opens on the latest month, and All year loads no month detail. Rules (`nvs-performance-rules.ts`): `yearScopeLine(papers, grade)` → "All year · July to November" (first and last month with results for the Grade filter; one month named once); `yearChartMonths(data, grade, paperFilter)` → every calendar month from the first to the last month with results for the Grade filter, each with `point` = the month tiles' four figures over the filtered set's student × Paper rows (the Grade filter's Papers, or one Paper Series) or null when it had no sitting with results here (a Paper nobody here opened gives no point), and `papersHeld` = the filtered set's Papers with results anywhere that month; `yearPaperOptions(papers, grade)` → the Paper Series the grade held this year (by grade, then label); `shortMonthName`. `YearCharts` draws Average score, Accuracy, Attempt rate, Time spent (recharts `LineChart`, band x-axis so a dot sits over its month's text, no `connectNulls` so missing months break the line and a lone sitting is a dot), the drawing `aria-hidden`, with month and figure as text under each point (a month without a point keeps an empty, hidden column — never a zero) and "Papers held: Jul 10 · Aug 10" (months with none left out). The Paper filter opens on All papers; a series the Grade filter no longer offers counts as All papers.
- **NVS Performance Subjects weak again and again** (#553 slice #593, PF-G1–PF-G3, PF-G5): no new route or read; built from the year response's per-subject results. Rules (`nvs-performance-rules.ts`): `weakSubjects(data, grade)` → `months` (the months with results for the Grade filter, the All year scope line's) and `rows`, one per Paper Series × subject over the series' held Papers (`hasResults(paper)`: status `results` or `no_attempts`, so a held Paper nobody here opened still counts as a sitting in the series' window, while `awaiting_results` / `closed_no_results` do not); a cell = mean over the Paper's results of each student's subject Score (marks ÷ max marks, negatives kept), `under20` on the rounded value; `under20Months` = which of the Paper Series' last 3 held sittings the subject was under 20% in (a sitting with no result for the subject is in the window and not under 20%); `enoughSittings` = the series has 3; `weak` = `enoughSittings` and ≥ 2 under 20%. Groups are ordered by weak-subject count (then grade, label); subjects by a fixed paper order (`PAPER_SUBJECT_ORDER`, then A → Z), since the year read has no subject position. `weakSubjectVerdict`, `weakSubjectsShown(rows, view, filters)`, `weakSubjectCounts`, `weakSubjectFilterOptions`, and `weakSubjectSheet(months, rows)` (one sheet of the given, on-screen rows, with a "Weak again and again" Yes/No column). Comparisons (PF-G4) are phase 3.
- **NVS Performance Students over the year** (#553 slice #594, PF-H1, PF-H2, PF-H4): no new route or read; built from the year response's overall results, `enrolled` and `students`. Rules (`nvs-performance-rules.ts`): `yearStudents(data, grade)` → `months` (months with results for the Grade filter, newest first) and `rows`, one per student × Paper Series with a result on one of its held Papers (status `results` or `no_attempts`, so a Paper nobody here opened is still a sitting). A student's joining month = the earliest month they are on an `enrolled` list or have a result (`enrolled` already applies the Test Attendance joining rule; joining dates are mostly load dates, db-service#885). Only the series' held Papers from that month on are sittings: a cell is the Score (`struggled` = marks ≤ 0), `not_attempted` ("—") or `blank` (not held, or before joining). `struggledMonths` = which of the last 3 sittings the student Struggled; `struggling` = ≥ 2 of them. `direction` = `studentDirection(scores)` slices the last 3 attempted sittings first (never reaching back to a 4th sitting) and returns `not_enough` if fewer than 3 or if any of those 3 scores is null/non-finite; otherwise compares on rounded whole percentages (±10 inclusive = Flat, then strictly up / down, else Up and down). `yearStudentCounts`, `yearStudentsShown(rows, view, filters)` (Exam preparing for incl. `not_set`, series key, name / ID search), `yearStudentFilterOptions`, `yearCellText`, `struggledInText`, `directionText`.
- **NVS Performance Students over the year: subject rows and download** (#553 slice #595, PF-H3, PF-H5): no new route or read; built from the year response's per-subject results. Rules (`nvs-performance-rules.ts`): `yearStudentSubjectRows(data, row)` → the subjects the student has a result for on the row's Paper Series (`PAPER_SUBJECT_ORDER`, then A → Z), each with a cell per month column of the row: `blank` / `not_attempted` copied from the row's cell; on an attempted sitting, `blank` when no result on that Paper has the subject and `not_attempted` when the student's result lacks it; else the subject Score with `classAverage` (mean over that Paper's results of each one's subject Score) and `belowClassAverage` (rounded values). `yearStudentSheets(data, months, rows)` → **Students** and **Students + subjects** (`YEAR_STUDENT_SHEET_NAMES`) of the given, on-screen rows in order; cells as `yearCellText`; Direction and Follow-up on student rows only. `YearStudents` opens only rows whose student has a result with subjects on that series. File `nvs-performance-<school code>-year[-grade-<g>]-students-<view>.xlsx` (`yearStudentsScope` in `NvsPerformanceTab`).
- **NVS Performance Student report** (#553 slice #599, PF-I1–PF-I6): no new route or read; built from the year response. Rules (`nvs-performance-rules.ts`): `studentReport(data, userId, seriesKey)` → null unless the student has a Students over the year row on the series (`yearStudents(data, "all")`); else `row` (that row, so Direction and Struggling match it), `otherSeries` (the student's other rows, by grade then label), `tiles` (`attempted` of `held` = the row's non-blank cells; `classAttemptedShare` = mean over the series' rows of attempted ÷ held since joining; `student` / `class` = `groupFigures` over the results on the sittings the student attempted), `sittings` newest first (one per non-blank cell: the student's and the class's figures on that Paper; `change` = shown whole-percent score minus the previous attempted sitting's; `belowClassAverage` on rounded values; `struggled`, `under90`), and `subjects` (`yearStudentSubjectRows` over the same sittings, each cell with `change` since the previous sitting scored on that subject). `changeText` ("+35 pts", "−45 pts", "0 pts", "—"), `reportNotes` (Struggled, Under 90 min, Not submitted; or Not attempted).
- **NVS Performance Student report PDF** (#553 slice #600, PF-I7): no route; "Download PDF" on the Student report builds the PDF in the browser from the `studentReport` the page already holds (`downloadStudentReportPdf`, `src/lib/nvs-performance-pdf.ts`; jsPDF + jspdf-autotable by dynamic import on the click). File `<student name>-<paper series>.pdf` (only `/ \ : * ? " < > |` replaced). It carries the header, the tiles with the class figure, the four charts drawn natively (student solid with a dot per sitting attempted, class dashed), sitting by sitting and subjects sitting by sitting (red below the class average, Time spent amber when Under 90 min), all formatted with the rules' text helpers and `NVS_REPORT_FIGURES` (shared with the screen). A failure shows "Couldn't download this report. Please try again." beside the button. Never logs names or ids.
- **NVS Performance Students list: open a row, and download** (#553 slice #590): no new route or read. A row opens in place to `studentSubjectRows` (rules): its subjects from the year response's per-subject results, in paper order (each subject's first question in the month detail; unknown last, in the result's order before the detail loads), each with the Paper's class average on that subject; a subject's chapters come from the month detail's chapter rows (chapter order = first question), each with the class average on that chapter. A Paper with no chapter level has no chapter rows in the detail (`hasChapterLevel` in `monthDetailFrom`), so no chapter rows on screen or in the file. `belowClassAverage` (student, subject and chapter rows) compares the shown, rounded values. "Download students" builds `studentSheets(rows, data, detail, placement)` from the rows on screen in the order shown (tab, filters, search and column sort; every row): **Students**; **Students + subjects**; **Students + chapters** (dropped when none of the rows' Papers has chapters; `studentSheetNames` names them for the button without building). File `nvs-performance-<school code>-<month>[-grade-<g>]-students-<tab>.xlsx` (whole school) or `…-<paper key>-students-<tab>.xlsx`; disabled until the month detail loads. The button and failure line are the shared `SheetsDownload` (also "Download for teachers").

(SNS — `src/lib/sns.ts` — publishes session-creation messages, not a data store.)

## Decision table
| Operation | Backend |
|-----------|---------|
| Any read / list / dashboard | Postgres `query()` |
| Visit / curriculum / permissions / centre / Holistic Mentorship write | Postgres `query()` / `withTransaction()` (direct) |
| Student / batch / quiz-session / document-metadata write | DB Service `fetch` (Bearer token) |
| Quiz analytics read | BigQuery (`bigquery.ts`) |
| Performance deep-dive read | DynamoDB (`dynamodb.ts`) |
| Document file bytes | S3 (`s3.ts`) |
| NVS Monthly Tests | Postgres `session` (`test-set-list.ts`, ADR 0014) |
| NVS Test Attendance (opened / submitted per Paper) | BigQuery `fact_student_test_attendance` (`test-attendance-warehouse.ts`) |

## Gotchas
- **Never write students/batches/quiz-sessions directly to Postgres** — it bypasses the DB Service's invariants. Read them direct; write them through the Service.
- **Never interpolate SQL** — `$1` placeholders only.
- A missing-schema error (42P01/42703) means the connected DB lacks a DB-Service migration — fix it there, not by adding columns here.
- Don't add a second `pg.Pool` — reuse the `query()` singleton.

## Holistic progress query performance

The September 11, 2026 production Admin progress request for Program 1 / 2026–2027 hit PostgreSQL `57014` after the configured 15-second timeout (CloudWatch at 09:32:52 UTC). The live `centre_students` EXISTS membership view from DB Service #727 expanded repeatedly within the per-Mapping eligibility check. The empty HTTP 500 then surfaced as a client JSON parsing error; reset counters did not indicate zero mapped Students.

`listHolisticProgress` now materializes the selected current-year Program roster once and reuses it in both eligibility and Grade lookup. Keep both references on the same snapshot. Program, Academic Year, current-year, and Grade 11/12 constraints live in the snapshot; its consumers retain Student/School matching and the single-Grade check without repeating those filters. The snapshot carries only Centre ID, User ID, and Grade. The existing School predicate still scopes latest-Mapping selection, whereas a Student's first Mapping for Skipped/Pending is taken over the whole Program and Academic Year (not only the Schools in the viewer's scope or School filter) so Students & Progress matches the Student page (this changes what a School-filtered view shows for a Student who moved School, with or without a replacement); the single-Grade HAVING check and historical enrollment fallback remain intact. Do not replace the shared membership view or increase the database timeout to fix this consumer.

The progress route catches failures after preserving its auth/permission gates, returning a safe JSON 503 for statement cancellation/timeouts and 500 for other failures; logs contain only an error code. The client handles empty/non-JSON bodies and permits Refresh to recover, without surfacing errors from aborted requests. Local E2E fixtures mirror the current DB Service view so they exercise the same roster rules. Read-only production timing of the final SQL was approximately 1.1 seconds for 50 rows / 1,670 mapped Students; the previous query timed out. See the fix PR for final local and staging verification.

## Holistic Students & Progress coverage query (#343)

`listHolisticProgress` returns `coverage: { eligible, assigned, unassigned }` only for the current Academic Year with no Mentor filter and not for the CSV (`all`) read; otherwise `null`. It runs after reconciliation, in parallel with the list query. Shape:

- `holisticMenteeSchoolsCte` — in-scope Schools with at least one active current-year Mapping in the Program. The current-year School dropdown in `getHolisticProgressOptions` uses the same fragment, so selectable Schools and coverage cannot drift. The School scope predicate is applied here (`mapping_school` alias). The past-year dropdown still uses latest-Mapping history.
- `CURRENT_ELIGIBLE_ROSTER_CTES` — a query-local `MATERIALIZED` Program/year `centre_students` snapshot (Grades 11/12), joined to the Program's active Centres and grouped by (School, Student User) with exactly one Grade, then restricted to mentee Schools, non-dropout Students, `school_code`, Grade and Student search. The Unassigned-list slice reuses this building block.
- A pair is Assigned when an active current-year Mapping exists for that Student at that School and Program, exactly like School Assignment Coverage.

The Mapping module's `ELIGIBLE_ROSTER_CTE_SQL` is untouched; parity is enforced by `holistic-progress.spec.ts` against the Teacher roster API. `EXPLAIN (ANALYZE, BUFFERS)` inside `BEGIN READ ONLY` on a local production-derived snapshot (September 24, 2026; 1,808 / 191 active Mappings): coverage 231 ms (Program 1) and 14 ms (Program 78). The current-year School options query measured 2.4 ms (Program 1) and 0.8 ms (Program 78) on the snapshot. The snapshot is a local clone, not live production; never invoke `listHolisticProgress` against production, because its reconciliation mutates.

## Holistic Unassigned Student list (#344)

`listHolisticProgress` dispatches on `filters.progress`. Every value except `unassigned` runs the assigned-Mentee query (SQL text unchanged). `unassigned` runs `listUnassignedStudents`: `holisticMenteeSchoolsCte` + `CURRENT_ELIGIBLE_ROSTER_CTES` (reused, not copied), keeping pairs with no active current-year Mapping for that Student at that School and Program. Each row carries its Grade's `activePhaseId`: the highest-position `open` Phase for that Grade in the Program/year Plan (same rule as the School roster). With `phase_id`, rows are limited to that Phase's Grade within this Program/year Plan, so an unknown or foreign Phase gives an empty list. Sorts reuse `progressOrder`; the CTE exposes `NULL` Mentor, Phase and Progress columns, so those sorts fall back to the tie-breakers. Rows are paged at 50; CSV (`all`) returns every row. Under Unassigned, `counts.total` is the list total and the four progress counts are 0. Reconciliation still runs first, and coverage still ignores `progress`. The route rejects `progress=unassigned` with a past year or `mentor_user_id` (422, before authorization).

On the same local snapshot (September 24, 2026), the Unassigned SELECT took 22–37 ms warm (279 ms cold) for a 50-row Program 1 page, 24 ms for all rows, and 20 ms for Program 78. It is a local clone, not live production.

## Holistic Grade 12 phase labels

Student detail now returns only real current Grade 12 phases when no continuing Grade 11 history applies; it no longer invents four placeholder tabs or forces numbering to start at 5. Plan-wide numbering was kept at the time (the reported Maharashtra plan displayed Grade 12 as Phase 2); issue #516 replaced it, see "Holistic Phase numbers" below. Continuing prior-year history, phase IDs, context precedence, permissions and database access are unchanged. Missing generated profiles do not change numbering and do not establish source-form completion. No schema/data repair is involved.

## Holistic Phase numbers

Issue #516 (Audience: the six Holistic Mentorship Programs; nothing for NVS Schools). The displayed `Phase N` is per Grade: a Phase's place among its own Grade's Phases in Plan order, plus 3 for Grade 12. Grade 11 Phases read 1, 2, 3 and Grade 12 Phases 4, 5, 6, whatever order the Grades' Phases were added in (JNV CoE's Plan runs Grade 11, 12, 11, 12 and used to read 1, 2, 3, 4).

- One rule, in client-safe `src/lib/holistic-phase-number.ts`: `holisticPhaseNumber(grade, placeInGrade)`, `withHolisticPhaseNumbers(phases)` (requires `grade`, `position`, and `state: HolisticPhaseState`), `isHolisticPhaseInSequence(state)`, `holisticPhaseInSequenceSql(phaseAlias)`, and `holisticPhaseNumberSql(phaseAlias, gradeNumberExpr)`. Let `before` = earlier-position Phases **in the sequence** (`locked`, `open`) of the same Grade: in-sequence and `archived` Phases take `before + 1` (+ 3 for Grade 12), and `replacement_draft` takes `before` (its target, right before it). Used by `getHolisticPhasePlan` (Phase Setup), `numberPhases` in `holistic-student-phase.ts`, `listAssignedMentees` and `getHolisticProgressOptions` in `holistic-progress.ts`, `heatmapPhases` in `holistic-challenge-category-heatmap.ts`, and `getHolisticPhaseOpenImpact` / `getHolisticPhaseReplaceImpact` / `validateOpenOrder`.
- Nothing stores the number. `holistic_mentorship_phases.position` still drives Active (highest-position `open` Phase per Grade) and Skipped (`phase_position` vs `initial_active_position`). The 3-per-Grade limit (`gradeIsFull`, `overfullGrade`, `fullGrades`) counts only Phases in the sequence (`locked`, `open`).
- A Grade holds at most `HOLISTIC_PHASES_PER_GRADE` (3) Phases per Plan. `addHolisticPhase`, and `updateHolisticPhase` when the Grade changes, return 422 "Grade N already has 3 Phases" (`gradeIsFull`). Both run under the Plan row lock: add takes it in `lockPhasePlanForYear`; a definition save, a state change and a delete take it first in `lockPhasePlanForPhase` (called from `checkedPhase`) and only then lock the Phase row (`getMutablePhase`, `FOR UPDATE OF p`). That is the same Plan-then-Phase order reorder uses (`lockPhasePlanForYear`, then `loadReorderPhases`), so a Grade change, which updates the later Phases of the Plan while it holds the Plan row, cannot deadlock with another save, state change, delete or reorder: the other request waits for the Plan row and then goes on, with 409 "Phase changed" when its Phase was one the Grade change renumbered. A Grade change renumbers only never-opened Locked Phases, so that 409 reaches only Admin actions on those Phases. A Mentor write or Dictation clip cannot deadlock with it either: its write check (`loadHolisticMentorWriteScope`, #536) share-locks the Plan row before the Mapping and Phase rows, and it refuses a Locked Phase with 422. Before 25 Nov 2026 `getMutablePhase` locked the Phase row first and the Plan row with it (bare `FOR UPDATE`), and a save or state change of a later Phase racing a Grade change ended in `deadlock detected` (reproduced on local Postgres). A save that keeps the Phase's Grade is never counted, so a Plan that somehow holds more than 3 in a Grade stays editable. Copy previous year (`createHolisticPhasePlan`) refuses with 422 "The prior Plan has more than 3 Phases in Grade N" when a Grade of the source Plan is over the limit (`overfullGrade`), so a copy cannot show two Phases with one number; no production Plan had more than 3 per Grade on 20 Nov 2026.
- No change to another Phase renumbers an opened or used Phase. Add appends, Move swaps two never-opened Phases of one Grade, and Delete is refused when a later Phase was opened, so none of them renumbers one. A Grade change would (every later Phase of both Grades shifts), so `validateGradeChange` returns 422 "Changing the Grade would renumber an opened or used Phase" when a later-position Phase of the old or the new Grade is open, frozen, ever opened or has Notes. This rule never refuses the last Phase of a Plan (the 3-per-Grade limit and the frozen rule still can). A Phase whose own Grade changes, which stays possible until Notes exist and only while the Phase is Locked (an Open Phase keeps its Grade, #536), takes a number in its new Grade. An allowed Grade change adds 1 to the `revision` of the later Phases of both Grades (`bumpPhasesRenumberedByGradeChange`), as delete and reorder do for the Phases they renumber, so an Admin acting on a page that still shows the old number gets 409 "Phase changed". Each of those Phases also gets a `reordered` audit row with the same actor, in Plan order, after the changed Phase's own `definition_updated` row (the order a delete writes them in). The refusal query is unit-tested against a mocked client and was checked on a local database by hand; no automated test executes it. The reorder action keeps the Grade of every position (`validateReorder`, `loadReorderPhases` reads each Phase's Grade): a Phase that moves must land on a position that held a Phase of its own Grade, else 422 "Phases can be reordered only within their Grade". So each Grade's Phases only trade places among that Grade's positions, every Phase that does not move keeps its number (also with gaps in `position` and with more than 3 Phases in a Grade), and an opened or used Phase, which cannot move, is never renumbered by a reorder. Revisions of the whole request are checked first (409), then the Grade rule and the opened-or-used rule (422). Phase Setup only sends same-Grade swaps, so it never meets the 422; a direct API call or a stale page can.
- Phase Setup (`PhasePlanSetup.tsx`) lists the Plan in two groups, Grade 11 then Grade 12. Move up / Move down swap a Phase with its neighbour in the same Grade among Phases in the sequence (`gradeNeighbour`) and send only Phases in the sequence to the reorder action (Archived Phases and Replacement Drafts stay at their positions); Add Phase starts in the first Grade with room and is off when both are full; a full Grade's button is disabled for a Phase of the other Grade (never the Grade the Phase is saved in), with the reason tied to the control by `aria-describedby`. The editor opens on the first Phase in list order (`firstListedPhase`), not the Plan's first position.
- Students & Progress lists its Phase filter options in-sequence first by displayed number, then Archived Phases in Plan order (`getHolisticProgressOptions` excludes Replacement Drafts and sorts after numbering).
- `src/lib/holistic-phase-number.integration.test.ts` runs the SQL form on a disposable local Postgres and compares it with the JS form (opt in with `HOLISTIC_PHASE_NUMBER_TEST_DATABASE=dbservice_test_...`; its rows are rolled back). The e2e Holistic fixture orders its Plan Grade 11, 11, 11, 12, 12, 12, where old and new numbers are the same, so e2e does not cover a mixed Plan.
- No schema or data change is needed for the numbers. Phase titles that already had a number typed in ("Phase 2 - ...") are data and need a one-off title fix on production.

## September investigation and verification record

These are dated findings, not fresh production measurements:

- DB Service #727 changed Centre membership to existence of a matching Centre
  Program batch. September 10 read-only validation added three expected Punjab
  memberships and removed none, with no observed dual-Centre students. This does
  not prohibit future multi-Program membership: consumer scoping and global active
  Mentorship Mapping uniqueness still need care. The earlier synthetic review
  concerns were not observed production blockers.
- LMS #321 merged September 11 as `b8c22901dad18f79a0f6ecba6de3c27230c0fb32`.
  Exact production Amplify job 151 passed; the reported Admin request returned
  200 in 1.585 seconds with 1,670 mapped Students. Filter, pagination, CSV,
  historical-year, auth and error-recovery checks passed without changing the
  recorded Mapping/Notes/audit aggregate counts. This was a smoke test, not a load test.
- LMS #332 staging job 537 verified real Maharashtra Grade 12 Phase 2 and Grade 11
  Phase 1, including missing/available profiles, for Admin and Teacher. No configured
  locked phase was available for the staging check; local tests covered it.
- LMS #334 addressed the hidden full Enrollment roster loaded by ordinary Admins
  even on a Holistic School tab. Same-snapshot full-row comparisons preserved
  360 School / 123 Centre results while query time improved from 5.68s to 0.45s
  and 2.05s to 0.24s respectively. Staging job 539 measured the incident School
  click at a 755ms median across three fresh browser contexts. One separate direct
  navigation readiness outlier remained unexplained; do not call every fresh
  browser context a cold server measurement.

#332/#334 merged September 18. Broader request-amplification follow-up is LMS
issue #333; a measured DB Service audit-index migration plus LMS query change is
tracked separately in #336. No audit index was applied during these investigations.
Production deployment of the September 18 stack was not established by these notes.
Evidence: sibling `release-records/holistic-phase-label-20260917/` and
`release-records/punjab-nodal-list-investigation-20260917/`.

## Holistic Mentor write scope (#378)

Mentor-owned Holistic writes (Post-Session Notes and Follow-up Notes) share one
guard in `src/lib/holistic-mentor-write-scope.ts`. `loadHolisticMentorWriteScope(client, { studentId, phaseId, schoolId, programId, academicYear })`
runs inside the caller's transaction in three statements: `FOR SHARE OF plan` on the Phase's Plan row
(no row, no scope: it returns null there), then the scope query with `FOR UPDATE OF mapping, phase`, then
the read of the Grade's Active Phase. Plan before Phase is the order every Phase Plan change uses. It requires
an active Mapping, a non-dropout Student, a single current Grade 11/12 roster Grade, no
privacy tombstone, and an applicable Phase: current-year, or a prior-year Grade 11 Phase
for a Grade 12 Mentee with prior-year Mapping history. It derives the prior Academic Year
itself. `checkHolisticMentorWriteScope(scope, actorUserId)` returns 404 `Not found` for
missing scope or a non-Mentor actor, 422 `Phase is not Open` for a Locked Phase, and 422
`This Phase is closed. …` (`HOLISTIC_PHASE_CLOSED_ERROR`) for a Closed one. Do not copy the query into new writers; call the helper so guard semantics and lock order stay identical.

### Closed Phases (#536)

Only the **Active Phase** of the Mentee's current Grade takes Mentor writes: the latest
ordered `open` Phase of the current Academic Year's Plan for that Grade. Every other
opened Phase is **Closed**: an earlier Open Phase of the Grade, and every prior-year Phase.
Closed is derived, never stored (`open` Phases other than the Grade's Active Phase are Closed; #614 adds `replacement_draft` and `archived` as stored states, see below).

- **Write path:** the loader returns `phase_active`. It share-locks the Plan row in its
  **own first statement**, then locks the Mapping and Phase rows, then reads the Grade's latest
  Open Phase in a **third statement**. Every Phase state change locks the Plan row `FOR UPDATE`
  first (`checkedPhase` calls `lockPhasePlanForPhase` before `getMutablePhase`), so a write
  that raced an Admin opening the next Phase waits, then sees the new Phase and is refused.
  Keep the Active read its own statement: a subquery in the scope query would read the
  snapshot taken before the wait. A Locked Phase, or one outside the current year's Plan,
  skips that read.
- **Lock order is Plan, then Phase, everywhere:** the Mentor write scope, state change,
  definition update, reorder and delete. Locking a Phase row before the Plan row in any of
  them deadlocks a Mentor save against an Admin reorder or delete (reproduced on the first
  version of this change; Postgres aborts one side with `40P01`, a 500).
- **Current year only:** "current" is `CURRENT_ACADEMIC_YEAR`, never the `academic_year` a
  request or screen names. The write scope, `getHolisticStudentPhase` (`active` / `closed`),
  the Progress `phase_availability` and `getHolisticPhasePlan` (`active`) all use it, so a
  past year's Plan has no Active Phase and takes no Mentor writes. `active` and `closed` are
  never both true.
- **Read model:** `getHolisticStudentPhase` adds `closed` to every unlocked Phase summary and
  to the selected Phase, with the same rule; `canEditNotes` is false when closed. Mentor tabs
  read Closed instead of Open/Skipped (Completed stays Completed); the selected Phase shows a
  closed notice naming the Phase that takes Notes, read-only Notes (an author still reads
  their unsubmitted draft, labelled as not submitted before the Phase closed) and a disabled
  Add notes. Admin/PM drill-down says "Closed Phase" and "Closed without Notes".
- **A form open when its Phase closes:** the save is refused with `HOLISTIC_PHASE_CLOSED_ERROR`
  (`src/lib/holistic-phase-messages.ts`, shared with the client). `PostSessionNotesEditor`
  recognises it on autosave, Submit and Save Changes alike, stops autosave and Retry, drops the
  navigation guard, and shows what was typed read-only under an alert, so the Mentor can copy
  it and leave. It shows no Completed badge or "Submitted by" line over that text (the server
  never took it) and calls `router.refresh()` once, so the Phase tabs and the Follow-up section
  catch up while the typed text stays (it lives in client state). The editor's React key
  includes the Phase revision, so `useNotesDefinitionPinnedOnRefusal` pins the revision and
  Questions the form was loaded with before that refresh: an Admin's definition edit made
  just before the Phase closed must not rebuild the editor and drop the text. The Follow-up pop-up does the
  same on that refusal: it stays open with the text read-only, Save off, and the page refreshed.
  **Dictation (#500) in that form:** a clip refused with the same message (the Phase closed
  before any save noticed) freezes the form the same way (`useDictationRecorder`'s
  `onPhaseClosed`). Once a form is frozen its recorder is dropped (`discard()`), as when the
  Mentor leaves it: a recording stops and releases the mic without uploading, a clip being
  transcribed is ignored when its words arrive, a failed clip's Retry goes, every mic and the
  "Finish dictating first" hint go with the inputs (the pop-up's mics stay, disabled), and the
  recorder no longer holds the page's one recording slot. The frozen text is exactly what was on
  screen when it froze; the server refuses a Closed Phase's clips anyway. The freeze is also latched
  in a ref (`frozenRef`) that work already in flight reads before the frozen form renders: a clip's
  words, a draft queued behind a save in flight, and Submit after its draft flush are all dropped,
  and a frozen form releases the leave-page guard even while that flush is pending. When a refresh
  brings the Phase back Closed before this form wrote anything, the forms stay as #536 left them
  (Notes read-only unless a correction is open; the pop-up's text and Save as they were, the server
  answering Save), but Dictation stops: the recorder is dropped and no mic is offered. A pop-up
  refused for a Closed Phase keeps Add notes off ("This Phase is closed") until newer page data
  arrives (the latch is tied to the `followUpNotes` array of the data in hand at the refusal; a
  refresh brings a new one), and from then on the server's `closed` decides.
  Pinned in `StudentPhaseWorkspace.dictation.test.tsx`.
- **Progress:** `phaseState` / the CSV **Availability** column is `active` | `closed` | `locked`
  (`closed` replaced `open`). Derived Pending / Skipped / Completed progress is unchanged.
- **Phase Setup:** `setHolisticPhaseState` refuses to open a Phase ordered before an Open Phase
  of the same Grade (`validateOpenOrder`, 422). `updateHolisticPhase` refuses a Grade change
  while the Phase is Open (`HOLISTIC_OPEN_PHASE_GRADE_ERROR`, 422): it would close or reopen
  other Phases without that check or the confirmation; the screen disables the Grade control.
  `GET /api/holistic-mentorship/phase-plans?program_id=&open_impact_phase_id=`
  (gate `phase_configuration_read`) returns `getHolisticPhaseOpenImpact`: the Phase that will
  close and counts only (assigned Mentees of the Grade without submitted Notes in it, and how
  many of those hold a draft with content), over the write scope's Mentee set, built from one
  `MATERIALIZED` roster snapshot (not a roster read per Mapping, which timed out in #321).
  `PhasePlanSetup` asks on every open and names the closing Phase from the server's answer,
  because its own copy of the Plan can be stale. If the impact read fails, the prompt falls back
  to the screen's copy and to "Check Students & Progress" in place of the counts.
  The open then sends back the Phase the prompt named: `expected_closing_phase_id` (the server's
  answer, or the screen's copy when the impact read failed; null for none). `setHolisticPhaseState`
  compares it, under the Plan lock, with the Grade's latest Open Phase (`validateExpectedClosingPhase`)
  and answers 409 `HOLISTIC_CLOSING_PHASE_CHANGED_ERROR` on a mismatch, so two Admins acting
  within seconds cannot close a Phase neither was warned about; the screen reloads the Plan,
  keeps any unsaved edits to that Phase, and shows that message (a different one if the reload
  fails). The API skips the check only when the field is absent, which this screen never does.
- **Undo:** returning an unused regular Active Phase to Locked makes the previous Open Phase Active
  and writable again (the only reopen for a Closed Phase). For a live replacement Phase (`replaces_phase_id`
  set), Undo replacement makes its Archived Phase Active and writable again while the replacement has no
  Mentor work and no waiting draft (#614).
- **Tests:** `holistic-closed-phases.integration.test.ts` (opt-in `HOLISTIC_NOTES_TEST_DATABASE`,
  real Postgres): the racing write and the reorder deadlock both drive the real Admin function,
  paused on a Phase row held by a third connection, and wait on `pg_stat_activity` instead of a
  timer; the two-Admins case runs the impact read and both opens for real. Unit tests sit beside each module.

### Replacing an Active Phase (#614)

**Deploy dependency:** avantifellows/db-service#897 (PR #899, migration `20261211141912_allow_holistic_mentorship_phase_replacement.exs`) **must be applied to an environment before this LMS code deploys** (the code selects `replaces_phase_id` and uses the two new states). **Rollback warning:** rolling LMS back is unsafe once the first `replacement_draft` is saved in production — prior LMS code treats any state other than `locked` as open (exposing unpublished drafts to Mentors, leaking Archived Notes back into Student Context and Performance notes, and shifting Phase numbers). Fix forward only.

- **Schema & states:** `holistic_mentorship_phases.state` accepts `locked`, `open`, `replacement_draft`, `archived`, plus nullable `replaces_phase_id` (unique; same Plan and Grade; `locked` rows cannot carry it; `replacement_draft` must carry it). `holistic_mentorship_phase_state_transitions` accepts `locked→open`, `open→locked`, `open→archived`, `replacement_draft→open`, `open→replacement_draft`, `archived→open` (Undo erases the replacement's transition rows rather than inserting undo rows). Phases **in the sequence** are `locked` and `open`.
- **Phase Setup writes (`src/lib/holistic-phase-plans.ts`, `/api/holistic-mentorship/phase-plans`):** all run under the Plan `FOR UPDATE` lock (`phase_configure` gate; impact GET uses `phase_configuration_read`, denying PM/PA/Teacher with 403). On refused saves, Phase Setup shows the server message and keeps the typed text (no automatic reload or copy-only mode):
  - `POST action: "prepare_replacement"` (`prepareHolisticPhaseReplacement`): inserts a `replacement_draft` at `target.position + 1` (shifting later Phases down in two statements `+10000` then final without bumping their `revision` or writing `reordered` audit rows; one waiting draft per target, else 409). Drafts may be saved with empty Guidance, cannot change Grade, never trigger the previously-opened confirmation, and can always be deleted (including after Undo, closing the gap with no revision bump). A regular target with a waiting draft refuses Return to Locked and Grade change with the waiting-draft messages; a live replacement with a waiting draft refuses Grade change as a replacement Phase (`"A replacement Phase cannot change Grade"`).
  - `GET ?replace_impact_phase_id=<draftId>` (`getHolisticPhaseReplaceImpact`): returns `{ programName, archiving: { id, number, title, submittedNotes, unsubmittedDrafts, followUpNotes } }` over every Notes row on the target Phase (not only active Mappings).
  - `PATCH action: "replace"` (`replaceHolisticPhase`): checks current year, draft revision, target still Active and matching `expected_archiving_phase_id` (409 otherwise), and `validateOpenReadiness`, then atomically flips target `open→archived` and draft `replacement_draft→open`, bumping both revisions and writing two transition rows.
  - `PATCH action: "undo_replacement"` (`undoHolisticPhaseReplacement`): requires live replacement (`open` with `replaces_phase_id`), Active, zero `holistic_mentorship_post_session_notes` rows, `frozen_at IS NULL`, and no waiting draft; flips `open→replacement_draft` and `archived→open`, and deletes the draft's transition rows and the restored Phase's latest `open→archived` row so the old Phase reads as continuously Open and the draft is an ordinary deletable draft. A live replacement never returns to `locked` (`HOLISTIC_REPLACEMENT_LOCK_ERROR`).
  - **Frozen & copy rules:** Archived Phases refuse edit, open/lock, delete, and reorder. Reorder accepts only Phases in the sequence (409 otherwise) and leaves Archived/draft positions intact. Copy previous year copies only in-sequence Phases with renumbered positions and empty `replaces_phase_id`. Draft clean-up on Mapping end / dropout and privacy tombstones continue unchanged on Archived Phases.
- **Who may read what:**
  - **Teachers (Mentors):** see only Phases in the sequence. `getHolisticStudentPhase` loads all four states for numbering and Skipped/Pending transition replay (transitions to `archived` count as not open), then trims Teachers to in-sequence Phases (masking Archived Guidance in SQL and querying Questions/Notes only for in-sequence ids). `GET .../phases/[phaseId]` returns 404 with no title for Archived/draft ids; `page.tsx` redirects Teachers from any non-visible Phase id to `getHolisticStudentActivePhaseId` (or the back link). Student Context skips Archived Phases as sources; entry-Grade Student Profile attaches to the first in-sequence Phase. Performance-tab notes (`src/lib/student-support-notes.ts`) exclude Archived and draft Phases for Teachers.
  - **Admins, Holistic Mentorship Admins, scoped Program Managers / Program Admins:** see Archived Phases read-only as `Phase N (archived)` on the Student page (with Guidance, Questions, submitted Notes, Follow-up Notes, and Student Profile without Regenerate if it was the entry Grade's first Phase), in Students & Progress (`phaseState: "archived"` checked before past-year `closed`, options ordered in-sequence then Archived, CSV `Phase N (archived)` / `archived`; for Skipped/Pending, a Student's first Mapping is taken over the whole Program and Academic Year rather than only the Schools in the viewer's scope or School filter, so the status matches the Student page — changing what a School-filtered view shows for a Student who moved School, with or without a replacement), in Challenge Category Heatmap (excluded from "All Phases" in single- and All-Programs mode, selectable individually with `-archived` CSV suffix), and in Performance-tab notes (` (archived)` suffix). Replacement Drafts are visible only in Phase Setup (`phase_configuration_read`); draft ids are treated as unknown in Students & Progress (assigned and Unassigned) and heatmap.
- **Mentor write refusals (`src/lib/holistic-mentor-write-scope.ts`):** all Mentor write paths (Post-Session Notes, Follow-up Notes, Dictation) run under `FOR SHARE OF plan` → `FOR UPDATE OF mapping, phase` → Active Phase read. Archived Phases return 422 `HOLISTIC_PHASE_REPLACED_ERROR` with `currentPhaseId` (passed through by all three routes); any `replacement_draft` Phase returns 404 `"Not found"`. The Student Phase UI freezes both Post-Session Notes and Follow-up Notes (and stops Dictation without counting usage) with the replaced alert, preserved text, and link to `currentPhaseId` **without** calling `router.refresh()` (refreshes wait until both sections are clean, with no probe request; the frozen notice's own link leaves without prompting while Back, Phase tabs, and closing the tab still ask when unsaved text exists).
- **Tests:** `holistic-phase-number{.test,.integration.test}.ts`, `holistic-phase-replacement.integration.test.ts`, `holistic-phase-replacement-views.integration.test.ts`, `holistic-phase-replacement-reporting.integration.test.ts`, `e2e/tests/holistic-phase-replacement.spec.ts`.

## Holistic answer length (#508)

Post-Session answers and Follow-up answers share one limit, `HOLISTIC_ANSWER_MAX_LENGTH`
(10,000) in the client-safe `src/lib/holistic-answer-limit.ts`. The Student Phase `PATCH`
route and `normalizeHolisticFollowUpAnswers` both reject longer answers with it, and the
Student Phase workspace shows an "N / 10,000" counter at 9,000 characters or more in every
editable answer box (draft, author's Edit, Add Follow-up Note). Read-only views show no
counter. Use this constant for any new answer-length check (e.g. Dictation, #500).

## Holistic Dictation usage records (#500, slice #509)

- **Table ownership:** `holistic_mentorship_dictation_usage_records` comes from db-service #858
  (migration `20261110151931_create_holistic_mentorship_dictation_usage_records`, plus
  `20261116113700_add_translation_to_holistic_dictation_usage_records`, a second migration because
  the first is already applied on staging); LMS inserts and updates it directly through `query()`
  (ADR 0005). Content-free: no Student, Phase, Question, text, translation or audio column, so it is
  outside Holistic privacy erasure. The second migration adds `detected_language` (Scribe's code,
  lower-cased, NULL when missing or not 1–16 characters) and `translation`
  (`not_run | skipped | ok | failed`, checked by the table). **Deploy order:** the LMS writes both
  columns on every clip, so apply `20261116113700` before deploying this LMS code (ADR 0013).
- **Write path** (`transcribeHolisticDictation` in `src/lib/holistic-dictation.ts`): limit check →
  insert `outcome='failed'`, `characters_returned=0`, `translation='not_run'`, `completed_at` NULL →
  ElevenLabs call → translation into English through OpenRouter unless already English (ADR 0013) →
  update to `ok` / `nothing_heard` / `failed` with `characters_returned` (length of the English text
  returned), `detected_language`, `translation` (`not_run` when Scribe failed or heard nothing,
  `skipped` when already English, `ok` translated, `failed` translation failed, which also makes
  the outcome `failed`), `completed_at`, and
  `audio_seconds = min(305, ceil(max(duration_ms/1000, last word end)))`. The route refuses a clip over
  305,000 ms (422) or 10 MB (413); 305 s is `HOLISTIC_DICTATION_MAX_CLIP_SECONDS` in
  `src/lib/holistic-dictation-limits.ts` (five minutes plus 5 s of timer slop, owner decision
  2026-11-13), and db-service #858 checks `audio_seconds BETWEEN 1 AND 305`. A request killed
  mid-call leaves the `failed`, uncompleted row, which still counts. The browser's cancel
  (`discard()` aborts the upload) is not passed to the provider call: the call finishes, the row
  is completed, and the seconds count. This is the agreed rule (ADR 0012: an abandoned clip
  still counts), so do not wire `request.signal` into `transcribeSpeech` or `translateToEnglish`
  without a new decision. Scribe and translation share one deadline, with a shorter cap for Scribe
  and for each translation attempt and one retry only when enough time is left (the numbers are in
  ADR 0013 and the constants in `src/lib/holistic-dictation.ts`).
  The route refuses an empty (0-byte) clip with 422 "Attach one audio clip" before this path, so
  it writes no row and makes no provider call.
- **Timestamps:** the columns are naive UTC and the shared Postgres session time zone may be
  Asia/Kolkata (the local test DBs are), so the insert writes `$now::timestamptz AT TIME ZONE 'UTC'`
  and `completed_at = now() AT TIME ZONE 'UTC'` explicitly; never rely on the `now()` default here.
- **Daily limit:** remaining = 1,800 − SUM(`audio_seconds`) of this Mentor's rows whose
  `inserted_at` is in the current Asia/Kolkata day (converted to a UTC window), floored at 0
  (`getHolisticDictationRemainingSeconds`). A clip is refused (429 `daily_limit`) when used +
  `ceil(duration_ms/1000)` > 1,805; the 429 body carries `remainingSeconds` (the real time left from
  that same used-seconds read, floored at 0) and no usage row is written. The check and insert are not atomic; racing tabs can overshoot
  by one clip each (accepted).
- **Write scope before the call:** `checkHolisticDictationScope` runs `loadHolisticMentorWriteScope`
  (plus submitted Notes for `follow_up`) in its own `withTransaction`, which commits before the
  provider calls, so no row lock is held while ElevenLabs or OpenRouter works. The loader takes
  #536's Plan share lock first (lock order Plan, then Mapping and Phase, as every Phase change), and
  its Active Phase rule refuses a clip for a Closed Phase with 422 `HOLISTIC_PHASE_CLOSED_ERROR`, uncounted.
- **Opt-in integration test:** `src/lib/holistic-dictation.integration.test.ts` with
  `HOLISTIC_DICTATION_TEST_DATABASE=dbservice_test_*` (IST day boundary, sum/floor, killed attempt,
  a five-minute clip and the 305 s cap against the table's check constraint, the
  `detected_language` / `translation` values for skipped, translated, failed and nothing-heard
  clips, and the `translation` check constraint). The disposable DB needs both db-service #858
  migrations, including `20261116113700`; ElevenLabs and OpenRouter are faked at `fetch`.

## Holistic Follow-up Notes (#377)

- **Table ownership:** `holistic_mentorship_follow_up_notes` is created by the db-service
  migration `20260930120000_create_holistic_mentorship_follow_up_notes`, but LMS reads and
  inserts rows directly (ADR 0005).
- **Immutable:** triggers reject ordinary `UPDATE` and every `DELETE`; a correction is another
  row. The only update exception is the complete privacy erasure described below. The
  insert trigger takes the per-Student privacy advisory lock, rejects a tombstoned Student, and
  requires submitted Post-Session Notes for the Student and Phase.
- **Write path:** `POST .../phases/{phaseId}/follow-up-notes` authorizes `follow_up_note_add`,
  normalises answers with `normalizeHolisticFollowUpAnswers`, then `addHolisticFollowUpNote`
  runs one transaction: the per-Student privacy advisory lock first (same order as privacy
  deletion), then the shared Mentor write-scope loader's `FOR UPDATE` on Mapping/Phase
  (404/422, including 422 for a Closed Phase, #536), then a submitted Post-Session Notes check (422), then `INSERT ... RETURNING id`.
  The trigger re-takes the same advisory lock. Success is 201 `{ id }`; the UI refreshes server
  data.
- **Read audience:** the same as submitted Post-Session Notes. `getHolisticStudentPhase` loads
  `selectedPhase.followUpNotes` for the open selected Phase only, newest first. Locked Phase
  summaries, Student Context, progress, and the CSV never read this table.
- **Privacy (#412):** a tombstone hides Follow-up Notes on read (same-query `NOT EXISTS`) and
  blocks new inserts. The companion db-service migration allows only a full replacement of
  non-null answers with `Content erased under approved privacy request` for that tombstoned
  Student; null slots and all metadata remain unchanged. Ordinary updates and deletes still fail.
  `deleteHolisticStudentContent` takes the Student advisory lock, clears the original content
  families, inserts the original tombstone, then erases Follow-up answers in a separate statement.
  It counts changed answer fields from their pre-update values and records a positive count in
  the immutable `holistic_mentorship_follow_up_erasures` audit, with the actual actor and reason.
  Existing tombstones use the same path without changing their original audit facts; repeats
  return zero and add no audit. Any erasure/audit failure rolls back the entire transaction.
  Deploy the schema before this LMS helper. Privacy erasure remains disabled in the endpoint
  and action policy; the external erasure process must adopt this contract separately. This
  change does not repair historical data or enable a production caller. See
  `patterns/holistic-privacy-erasure.md` for ordering, verification and rollback limits.
- **Code:** `src/lib/holistic-follow-up-notes.ts` (write), `src/lib/holistic-student-phase.ts`
  (read), `src/lib/holistic-follow-up-questions.ts` (client-safe question keys, text, and
  normaliser), `src/lib/holistic-mentor-write-scope.ts` (shared scope guard).

## Holistic Challenge Categories (#457)

- **Catalogue:** `src/lib/holistic-challenge-categories.ts` (client-safe) is the single source of
  the 16 fixed Categories (6 Academic, 10 Non-academic; codes `academic.*` / `non_academic.*` are
  stored and stable, labels may change, ADR-0004), the group labels, validation, grouping, toggling,
  Question placement and the heatmap percent. Import its helpers; never restate a rule.
  Placement (Notes form and the Phase Setup hint): each group sits above the first Question by
  position whose text says "academic challenge" / "non-academic challenge", any case. "non
  academic" and "nonacademic" count as Non-academic too, and never as Academic; a Question naming
  both is Non-academic only.
- **Storage:** `holistic_mentorship_post_session_note_challenges` (db-service #806), one row per
  code, unique `(notes_id, category_code)`, no DB CHECK on codes. Its insert/update trigger shares
  the post-session privacy guard (Student advisory lock, rejects tombstoned Students). Raw SQL (ADR-0005).
  **Deploy db-service #806 first**, including migration `20261026101410` (the tombstone's
  `post_session_challenges_erased` column): without the table every Notes read, write and erasure
  fails, and without the column every privacy erasure fails.
- **Validation order:** the student-phase PATCH requires `challenge_categories: string[]` in every
  mode (else 422 `Invalid Notes`). `validateHolisticChallengeCategories(codes, { final: false })` runs
  in the route and again in `saveHolisticNotes` for every mode (trimmed; unknown/duplicate → `Unknown
  Challenge Category`; No major issue mixed in its group → 422). Submit / Edit notes then check
  tokens, state, every answer, and only last ≥1 Category per group (`final: true`).
  A Notes tab left open across the release sends the old payload and gets 422 on its next
  autosave until reloaded; say so in release notes.
- **Writes:** Categories are replaced (delete + insert the validated set) in the same transaction as
  the answers. **Has content** = any answer row **or** any Category row: it drives erased-draft
  claiming on write and read, and a Categories-only first draft creates Notes and freezes the Phase.
- **Erasure:** Category rows are Notes content, deleted with the draft answers on Mapping end,
  Mapping-scoped removal/reassignment and reconciliation, and by `deleteHolisticStudentContent`
  (before the tombstone). The tombstone records `post_session_challenges_erased` (Category rows)
  next to `post_session_answers_erased` (answer rows only), so a Categories-only Note still counts.
  See `patterns/holistic-privacy-erasure.md`.
- **Reads:** codes are returned in catalogue order with unknown stored codes dropped, wherever
  `answers` is (drafts to their author only). Students & Progress rows and CSV
  (`Academic Challenges` / `Non-Academic Challenges` before `Notes Author Name`) use submitted Notes
  only. MCP's `redactHolisticProgress` hides `challengeCategories` with `answers` unless
  `include_notes=true`: add any new Notes-content field there too. Submitted Notes without
  Categories read "Categories not recorded"; Student Context carries them only when Notes-based.
- **Heatmap:** `GET /api/holistic-mentorship/challenge-categories` (`program_id` number or `all`,
  `academic_year`, `grade` 11|12, optional `phase_id`, optional `format=csv`) gates on `program_read`
  (Teachers 403); bad filters, an off-Plan or `replacement_draft` Phase, or `all` with a Phase are 422.
  Under "All Phases" (`phase_id` null), only Phases **in the sequence** (`locked`, `open`) count,
  leaving Archived Phases out in both single-Program and All-Programs mode; an Archived Phase can still
  be picked individually (listed after in-sequence Phases using `withHolisticPhaseNumbers`). One SQL
  aggregation counts each Student once per code over `submitted` Notes with ≥1 Category, under the latest
  Mapping **after** the School-scope predicate (`started_at DESC, id DESC`), across all requested
  Programs. Schools are keyed by id (`school.code` may be null or shared). `total` is over the same
  Students; hidden Schools = in-scope Mapping Schools with n = 0. Counts only, no Student identity.
  The CSV reuses the grid's percent and `csvCell`; its filename encodes year, Grade, Program, Phase
  (ending in `-archived` when an Archived Phase is picked).
- **Tests:** `holistic-challenge-categories.test.ts`, `holistic-notes.test.ts` and
  `holistic-notes.integration.test.ts` (opt-in `HOLISTIC_NOTES_TEST_DATABASE`),
  `holistic-privacy.integration.test.ts`, `holistic-progress.test.ts`, the MCP route test,
  `holistic-challenge-category-heatmap{,.integration}.test.ts` (opt-in
  `HOLISTIC_HEATMAP_TEST_DATABASE`), the heatmap route test, and the Holistic Playwright specs. The
  e2e fixture seeds one categorized Grade 12 Phase 4 Note; see `patterns/debug-e2e-fixtures.md`.

## Blended Learning Mentee list (#442), Mentor cards (#452), Flags feed (#453), detail (#444), logging (#445), Action Items (#446), Mentor Flags (#447), photos (#448), Call Recording drafts (#449, retry/discard #450, review and save #451), playback (#454) and the links load script (#455)

- **Tables:** the `blended_learning_*` tables are created by db-service (Mappings:
  `20260921120000` + its ensure migration; the other eight: PR #804,
  `20261022120000`–`20261022120700`). af_lms reads and writes them directly over SQL (ADR 0005)
  through `query()`/`withTransaction`, never through DB Service HTTP.
- **Mapping source:** active Mappings for `CURRENT_ACADEMIC_YEAR`, i.e. whose period contains now:
  `started_at <= (now() AT TIME ZONE 'UTC') AND (ended_at IS NULL OR ended_at > (now() AT TIME ZONE 'UTC'))`
  (columns are UTC `timestamp`; half-open, so a zero-length row contains nothing). A Mapping the
  db-service import sheet dates in the future grants nothing until it starts, though it already
  holds the partial unique index's one running slot; on a reassignment db-service ends the old
  Mapping at the new one's `started_at`, so the old Mentor keeps the Student until then. A
  db-service exclusion constraint (added alongside this change) keeps one Student's periods in a year from overlapping, so at
  most one row is active at any instant. Only Students not marked a dropout count (`student.status = 'dropout'`; NULL or any other
  status stays in), written once as `activeBlendedMappingSql(alias, yearParam)` in
  `src/lib/blended-learning-access.ts` (`notBlendedDropoutSql(studentIdSql)` is the dropout
  half). Every Blended Learning scope uses it: `canAccessBlendedStudent` (so a dropout's page,
  log form, Conversations and write routes are a 404), `lockMappingInScope`, `listMentees`,
  `listMentorCards`, `getMenteeDetail`, the Flags feed (a dropout's flags are hidden from
  every viewer, admins included, and from "N new" and the Mentor filter), and Common Action
  Item targets (count, preview, Mentor "(N students)", push and push again never reach a
  dropout; a pasted dropout ID is listed as "found but with no active mentor"). Mapping rows
  are never changed, so a Student whose status changes back reappears. Only the links import
  reads the raw rows (`currentBlendedMappingRowSql`: not yet ended, i.e. running or ending in the
  future, started or not), so a dropout's, a future-dated Mapping's and a future-ended Mapping's
  links stay loaded. It reads Students through `EXISTS`, so one mid-handover (old row ending as its
  successor starts) is matched once.
  Already-materialised Common Action Items on a dropout keep counting in the item's Open/Done.
  **Hidden Grades (15 Dec 2026, PM decision):** Students whose latest current grade enrollment is in
  `BLENDED_HIDDEN_GRADES` (`src/lib/constants.ts`; today only 10, a separate programme) are left out the way
  a dropout is. `shownBlendedStudentSql` holds both rules: `activeBlendedMappingSql` includes it, and admins'
  Flags and their Mentor filter, which need no Mapping, apply it directly. A Student with no grade stays in.
  The rows stay; taking the Grade out brings them back (the list may be empty). As with a dropout, Common
  Action Items already given to them keep counting.
- **Read model:** `listMentees({ access, mentorUserId?, studentId?, today })` in
  `src/lib/blended-learning-mentees.ts`. One query per list: grade from the current grade
  enrollment (`enrollment_record`, `group_type = 'grade'`, `is_current`), program from the
  active Mapping, the latest Conversation and latest Attempt (`(occurred_on, id)` DESC, through
  `LATERAL`), `blended_learning_student_links.legacy_last_contact_on`, and the open draft
  state (`transcribing|ready|failed`). A Mentor always gets their own Mentees, whatever
  `mentorUserId` says; a Mentor without a Mentor user id gets an empty list without a query.
  Rows are grouped (Talk to First = any reason) and sorted in JS by the pure policy.
  Each row also carries `programStudentId` (`student.student_id`, kept as text so leading zeros
  survive) and `category` (`student.category`), both nullable; `studentId` stays `student.id`
  for links. The table gives each its own column right after Student ("Student ID" in
  `font-mono`, "Category"; "—" for NULL); a card shows both on the muted line under the name
  ("ID <id>  Category <value>"). To fit at 1024 px the table uses tight paddings, lets names,
  headers and Program wrap, and shows View / New log as 44 px icon buttons (aria-labelled)
  below `xl` (1280 px).
- **Mentor cards (#452):** `listMentorCards(access, today)` in the same module, for
  `view_mentors` only (anyone else gets `[]`). It reuses the list's query unnarrowed (one row
  per active current-year Mapping, with the Mentor's `user` name, else email) and counts per
  `mentor_user_id`: `assigned`, `grade12`, `grade13`, `talkedLast7` (`talkedToInLastWeek`) and
  `notSpoken30Plus` (`thirtyDaysOrMore`, so no Last Contact counts). Same Last Contact as the
  list, so Attempts and drafts never count. Cards sort A–Z by name.
- **Talk to First policy:** `src/lib/blended-learning-talk-to-first.ts`, pure and client-safe:
  `talkToFirst`, `latestEntryKind`, `lastContactOf`, `compareTalkToFirst`,
  `talkedToInLastWeek`, `thirtyDaysOrMore` (days_since ≥ 30 or no Last Contact). IST calendar dates as `YYYY-MM-DD`. Last Contact is the latest
  Conversation, else the exact `legacy_last_contact_on` (the Profile Doc's latest dated
  conversation), else none (`no_contact`). Drafts never feed it.
- **Search and filters (#443):** client-side in `src/app/blended-learning/FilteredMenteeList.tsx`
  over the already grouped and sorted `MenteeList` (about 46 Mentees per Mentor, so no server
  pagination). The search ("Search by name or Student ID") is a trimmed, case-insensitive
  substring match on the name or `programStudentId`. Gender and Program
  options come from the list itself; Grade is fixed to 12/13. "30 days or more" uses the
  policy's `thirtyDaysOrMore(daysSince)`, so no Last Contact counts and a legacy date counts from
  its day. Filters combine (AND), keep both groups and their order, and are not in the URL.
  When nothing matches, one empty-state card replaces both groups. The mockup was not available
  to this slice; control copy follows the PRD ("Search by name", Gender, Grade, Program,
  "30 days or more", "Clear filters").
- **Mentee detail (#444):** `src/lib/blended-learning-mentee-detail.ts`. `getMenteeDetail(access,
  studentId)` checks `canAccessBlendedStudent`, then reads the profile from the active Mapping
  (program), the current grade enrollment, `user.phone`/`user.whatsapp_phone` (WhatsApp is
  dropped when its last ten digits match the phone; `student.father_phone`/`mother_phone`/
  `guardian_phone` are never selected), `blended_learning_student_links` and the open draft.
  History is every `blended_learning_conversations` row for the Student, `occurred_on DESC, id
  DESC`, with a photo count and `has_notes` flag (the notes HTML itself is not sent to the
  page); Action Items (by `position`) and Mentor Flags (Emotional Well-being, Physics,
  Chemistry, Maths) are fetched per Student and grouped in JS. `getConversationNotes` and
  `getConversationPhotos` resolve the Conversation's Student first, so an Attempt id, a missing
  id or an out-of-scope Student all read as null → 404. Photos are presigned with the existing
  `presignDocumentPage` at a 5-minute TTL; the route logs only the error name on a presign
  failure (502), never the key. Notes render from stored HTML as-is; the write path sanitises
  before insert (#445).
- **Logging a Conversation or Attempt (#445):** `logEntry(access, studentId, body, today)` in
  `src/lib/blended-learning-log-entry.ts`, behind `POST /api/blended-learning/students/[id]/entries`
  (401 / 403 for other roles and read-only / 404 out of scope or malformed id / 422 validation with
  `{ error, fieldErrors }` / 201 `{ entry, mentee }`). Validation runs before the transaction
  (`validateEntry` in `src/lib/blended-learning-log-entry-input.ts`; the session-detail checks it
  shares with draft creation live in `src/lib/blended-learning-session-details.ts`):
  `occurredOn` a real `YYYY-MM-DD` not after today IST; a Conversation needs mode
  `call|in_person`, spoke-with `student|parent_or_sibling|both`, an integer 1–240 duration and a
  non-blank summary; an Attempt takes only an optional note (blank → `NULL`). One
  `withTransaction` re-reads the active Mapping `FOR SHARE` (none, or another Mentor's for a
  Mentor → 404) and inserts the row with the Mapping's `mentor_user_id`, `program_id` and
  `academic_year`, plus `logged_by_email` = the actor (an admin logging on a Mentor's behalf
  keeps the mapped Mentor). `23514` (checks, the Conversation append-only trigger) and `23505`
  map to 409. After commit, `mentee` is the Student's `listMentees` row (`studentId` filter), so
  the confirmation shows exactly what the list now says. Draft save (#451) runs inside the same
  transaction (below).
- **Action Items (#446):** only `kind: "conversation"` accepts `actionItems[]` (`{ owner:
  student|mentor|parent, text }`; a missing owner or blank text gives a 422 keyed
  `actionItems.<i>.<field>`) and `completeActionItemIds[]` (positive
  integers, de-duplicated). Either key on an Attempt is a 422. Inside the same transaction the
  new items are inserted with `position` 1..n after the Conversation. The ticks are one
  `UPDATE … SET status = 'done', completed_by_conversation_id, completed_by_email, completed_at,
  updated_at WHERE id = ANY($3::bigint[]) AND status = 'open' AND student_id = $4`. Fewer
  returned rows than ids throws when a missed id still exists (already done or another
  Student's), so the whole save rolls back and returns 409; a missed id with no row (deleted by
  a Common Action Item's removal or a Profile Doc re-sync) is skipped. af_lms makes only that open → done change, and
  `bl_action_items_completion_check` keeps the completion columns consistent. `getMenteeDetail`
  returns each item's `owner` and `openActionItems` (open items, newest Conversation first, with `agreedOn`). There are no
  reminders, overdue logic or item editing.
- **Mentor Flags (#447):** only `kind: "conversation"` accepts `flags[]` (`{ recipient:
  emotional_wellbeing|physics|chemistry|maths, comment? }`; blank comment → `NULL`). An unknown
  recipient, a non-text comment or the same recipient twice gives a 422 keyed
  `flags.<i>.recipient|comment` before the transaction (the `(conversation_id, recipient)`
  unique index would otherwise give 23505 → 409, never 500); `flags` on an Attempt is a 422.
  Flags insert after the Action Items with `raised_by_email` = the actor. After commit,
  `logEntry` awaits `notifyWellbeingFlag(flagId)` (`src/lib/blended-learning-wellbeing-notifier.ts`,
  server-only, `@aws-sdk/client-ses` `SendEmail`) for each Emotional Well-being flag only; a
  rollback calls nothing. The notifier never throws: it skips when SES or the recipients are
  unconfigured (no SES call), or when the flag is not well-being; it reads the Student, grade, program (the Conversation's), mapped
  Mentor and date by `query()`, never the comment, summary or notes; it sends one text email
  from `no-reply@avantifellows.org` to `BLENDED_LEARNING_WELLBEING_EMAILS` with an absolute
  `{NEXTAUTH_URL}/blended-learning/students/{id}` link, once, after commit. It writes nothing
  back: there is no resend path. An SES failure logs only the flag id and the error's name and the save stays 201; no retry in v1.
  Physics, Chemistry and Maths flags notify no one. The log form shows four switches
  (`role="switch"`), each revealing an optional comment; labels come from
  `students/[id]/flagRecipients.ts`, shared with the history chips.
- **Photos (#448):** the log form's picker (`students/[id]/log/PhotoPicker.tsx`, state held by
  the form so Attempt ↔ Conversation keeps it) downscales each picked image with
  `downscaleImage` and POSTs it alone as multipart `photo` to
  `POST /api/blended-learning/students/[id]/photos` → `uploadConversationPhoto(access, studentId,
  file)` in `src/lib/blended-learning-photos.ts` (401 / 403 other roles and read-only / 404 out of
  scope or malformed id / 422 not `image/jpeg|png|webp|heic`, empty or over 10 MiB / 502 S3
  failure, logging only the error name / 201 `{ s3Key, contentType, byteSize }`). The key is
  `{S3_DOCS_PREFIX}/blended-learning/photos/{studentId}/{uuid}.{ext}` (`blendedLearningPhotoPrefix`
  + `uploadObject` in `src/lib/s3.ts`). Only `kind: "conversation"` accepts `photoKeys[]`
  (strings). Before the transaction: more than five → 422 `photoKeys`; a key not exactly this
  Student's prefix + UUID + `jpg|png|webp|heic`, or a repeat → 422 `photoKeys.<i>`; then
  `HeadObject` per key (`headObject`), and a missing object → 422 `photoKeys.<i>`. The row's
  `content_type` comes from the extension and `byte_size` from S3, never from the client. Rows
  insert after the Action Items with `position` 1..n. The form refuses to save while a photo is
  uploading or failed. Orphaned objects from abandoned forms stay in S3 in v1. E2E has no S3, so
  `blended-learning-photos.spec.ts` answers the upload and save requests itself (it never saves);
  saved photos are covered by inserted rows in the detail spec.
- **Call Recordings and Conversation Drafts (#449):** `src/lib/blended-learning-drafts.ts`
  (server-only). The log form's "Call Recording (optional)" section
  (`students/[id]/log/RecordingUpload.tsx`, Conversation only, replaced by a note while the
  Mentee has an open draft) runs three steps; see `patterns/presigned-s3-upload.md`.
  1. `POST /api/blended-learning/students/[id]/recordings/upload-url` → `issueRecordingUpload`
     (401 / 403 other roles and read-only / 404 out of scope / 422 extension not
     `mp3|m4a|wav` (case-insensitive; the browser MIME type is ignored, so an empty one is fine)
     or size not 1 byte–200 MiB / 409 an open draft / 200 `{ uploadUrl, s3Key, contentType }`).
     The type comes from the extension (`audio/mpeg|audio/mp4|audio/wav`); the URL is a 15-minute
     presigned `PutObject` with that `ContentType` signed (`presignUpload` in `src/lib/s3.ts`); the
     key is `{S3_DOCS_PREFIX}/blended-learning/recordings/{studentId}/{uuid}.{ext}`
     (`blendedLearningRecordingPrefix`).
  2. The browser PUTs the file straight to S3 with XHR (`Content-Type` = the returned type),
     showing a progress bar. "Retry upload" restarts from step 1 after a failed PUT, or repeats
     only step 3 when the PUT finished; 403/404/409 refusals offer no retry.
  3. `POST /api/blended-learning/students/[id]/drafts` → `createDraft(access, studentId, body,
     today)` (401 / 403 / 404 as above / 422 `fieldErrors.s3Key` for a key that is not exactly
     this Student's prefix + UUID + `mp3|m4a|wav`, or when `HeadObject` finds no object or a size
     other than `byteSize`; 422 for optional session details: `occurredOn` a real date not after
     today IST, `mode`, `spokeWith`, integer 1–240 `durationMinutes`; blank → `NULL` /
     201 `{ draftId }`). One `withTransaction` re-reads the active Mapping `FOR SHARE`
     and inserts the draft (`transcribing`, the Mapping's Mentor/program/year,
     `created_by_email` = actor, content type from the key; S3's size is checked, not stored)
     and a `queued` Transcription Request with a server-generated UUID `request_key`; the
     open-draft unique index (`23505`) → 409. After commit it awaits `wakeTranscription`.
  - **Waking etl-next:** `wakeTranscription(requestKey)` mirrors Holistic Profile regeneration:
    `POST {BLENDED_LEARNING_ETL_URL}/api/internal/blended-learning/transcription-requests/{key}/enqueue`,
    Bearer `BLENDED_LEARNING_ETL_TOKEN`, body `{"environment": APP_ENV}`, 15 s timeout. No fetch
    when the URL or token is blank or `APP_ENV` is not staging/production. It returns nothing and
    never writes: on a network error or timeout the request stays queued; a non-2xx response is
    logged with its status only. etl-next runs each request under
    `blended-learning-{env}-{request_key}`, so a repeated wake is a no-op. Nothing logs the
    request key or S3 key.
  - **Status and polling:** `GET /api/blended-learning/drafts/[id]` → `getDraftStatus` (any
    Blended Learning user who can see the Student, read-only included; 404 out of scope or
    missing) returns `{ id, state, retryOffered }`. Retry is offered, to users who may
    `manage_draft`, for a `failed` draft or a `transcribing` one whose active request is still
    `queued` more than 10 minutes after it was created (`request_stale`; a younger one is waiting
    its turn in etl-next's sequential queue). The detail page's
    `students/[id]/DraftStatus.tsx` polls it every 15 s while the draft is `transcribing` and
    stops on ready/failed or when the page closes; a draft no longer open disappears. Each poll
    also refreshes `retryOffered`, and the page loads its first value via `getDraftStatus`.
  - **Retry and discard (#450):** `POST /api/blended-learning/drafts/[id]/retry` →
    `retryDrafting(access, draftId)`: a `transcribing` draft whose active request is still
    `queued` after 10 minutes is woken again with the **same** `request_key` (no new row); a
    `failed` draft gets, in one `withTransaction`, `UPDATE … SET state = 'transcribing' WHERE
    state = 'failed'` and a new `queued` request (new UUID key, the actor as
    `requested_by_email`), then `wakeTranscription`; 200 `{ id, state, retryOffered }`. Any other
    state (a queued request under 10 minutes old included), a lost race or the active-request unique index (`23505`) → 409.
    `POST …/discard` → `discardDraft`: `UPDATE … SET state = 'discarded', discarded_at = now()
    WHERE state IN ('transcribing', 'ready', 'failed')`, 200 `{ id, state: "discarded" }`, no
    rows → 409; the active request is left alone (db-service ignores a discarded draft when ETL
    finishes). Both need `manage_draft` (read-only → 403) and `canAccessBlendedStudent` (404).
    `DraftStatus` shows "Retry" on a failed draft, "Retry drafting" on a stuck one and "Discard"
    (after `window.confirm`, then `router.refresh()`) on every open draft, only when the page
    passes `canManage`. Discarding removes the panel and the list's "Draft ready to review" chip,
    and frees the Mentee for a new upload.
  - Drafts never change Last Contact, Talk to First, counts or flags: those read Conversations
    only. Abandoned uploads (no draft) stay in S3 until the lifecycle rule expires them.
  - E2E has no S3 or etl-next (both ETL vars are `" "`), so `blended-learning-recordings.spec.ts`
    checks the control (Mentor yes, read-only and open-draft Mentee no) and polling with
    `page.clock` over a draft it inserts and deletes for Ira (A1); upload and wake outcomes are
    route-tested. `blended-learning-draft-retry-discard.spec.ts` inserts `failed`/`ready` drafts
    for Ira (deleting her requests and drafts after each test) to cover Retry, Discard and the
    chip, and checks Rohan's fixture failed draft read-only (no buttons, POSTs 403).
  - **Review and save (#451):** the list's "Draft ready to review" chip (a link; on mobile cards
    it sits below the card's link, since links can't nest) and the detail panel's "Review draft"
    (only when the page passes `reviewHref`, i.e. the user can `log`) open
    `/blended-learning/students/[id]/log`. There `getDraftForReview(access, studentId)` (`log`
    permission + `canAccessBlendedStudent`) reads the `ready` draft's session details and
    `draft_summary`, `draft_action_items` (`[{text, owner}]`) and `draft_notes`
    (`[{heading, points[]}]`). The page prefills `LogEntryForm` (`draft` prop) with the drafted
    summary and Action Items; notes go through `draftNotesToHtml` (`src/lib/blended-learning-draft-notes.ts`,
    client-safe: `<h3>` + `<ul><li>`, every `& < > " '` escaped) into the Tiptap editor, which
    reports its normalised HTML on create. The kind choice and the recording upload are hidden. Saving posts `draftId`:
    `logEntry` locks `… WHERE id = $1 AND student_id = $2 FOR UPDATE` (missing, another
    Student's, or not `ready` → 409 "no longer ready", whole save rolled back), inserts the
    Conversation with the draft's `call_recording_s3_key`, `transcript_s3_key` and
    `source_draft_id` (the only link between the two), and last sets the draft `saved` (`WHERE
    state = 'ready'`, else 409). `draftId` on an Attempt or a non-integer is 422. Hand-logged rows store
    `NULL` in the three draft columns. `blended-learning-draft-review.spec.ts` inserts a full
    `ready` draft for Mentor C's never-contacted F1 (desktop) / F2 (mobile), saves it, and
    checks that a second save of the same draft is 409.
- **Recording playback and transcript (#454, ADR 0010):** admin only, in
  `src/lib/blended-learning-mentee-detail.ts`. History Conversations carry `hasRecording` /
  `hasTranscript` (key columns `IS NOT NULL`); the detail page renders
  `students/[id]/ConversationRecording.tsx` only when `canBlendedLearning(access,
  "play_recording")`, so Mentors (the uploader included) never see it. Both load on click.
  `GET /api/blended-learning/conversations/[id]/recording` → `getRecordingPlayback`:
  `HeadObject` NotFound → `{ expired: true }` ("Recording expired"); anything else, a non-404
  HEAD failure included (logged by error name only), → `{ expired: false, url }`, a 5-minute
  presigned GET. `GET …/transcript` → `getTranscript` reads etl-next's raw ElevenLabs Scribe
  JSON (`getObjectText` in `src/lib/s3.ts`, `NoSuchKey` → `{ expired: true }`) and returns
  `{ expired: false, turns: [{ speaker, text }] }`: non-spacing `words[]` grouped into
  consecutive runs by `speaker_id`, labelled "Speaker N" in first-speaking order (as etl-next's
  `speaker_text` numbers them); no words, or any word without a speaker, → one turn of the
  trimmed `text` with `speaker: null`. Mentor or other role → 403; a keyless Conversation, an
  Attempt or out of scope → 404; S3/JSON failure → 502. Neither route logs keys or transcript
  text. No app code deletes recordings (S3 lifecycle, 180 days). Ira's Conversation 20 days ago
  is seeded with both keys; `blended-learning-recording-playback.spec.ts` stubs the two routes,
  since e2e has no S3.
- **Flags feed (#453):** `src/lib/blended-learning-flags.ts`, all behind `view_flags` (Blended
  Learning Admins, read-only included). `listFlags(access, { mentorUserId?, recipient?, cursor }, cutoff)`
  reads every `blended_learning_mentor_flags` row joined to its Conversation (the Mentor is the
  Conversation's snapshot `mentor_user_id`, the program its `program_id`), the Student's `user`
  (contact via `contactNumbers`, shared with the detail page), current grade and links; newest
  first by `(inserted_at, id)`, 50 per page. The cursor is the last flag's id and the next page
  is the keyset `(inserted_at, id) < (that flag's)`, so ties on the second-precision
  `inserted_at` never duplicate or skip. `isNew` and `newCount` (`countNewFlags`, all flags,
  whatever the filters) compare `inserted_at >` the **visit's cutoff**: the viewer's previous
  `blended_learning_flag_views.last_seen_at` (no row → everything is new). A visit starts when
  the tab is opened without `?since=`: the page reads the cutoff (`readFlagsCutoff`, the
  timestamp(0) wall-clock value as `YYYY-MM-DDTHH:MM:SS`, never zone-shifted, or `never`) and
  renders `MarkFlagsSeen`, which POSTs `/api/blended-learning/flags/seen` → `recordFlagsSeen`
  (upsert `ON CONFLICT ((lower(viewer_email)))`, `last_seen_at = now()`). The filter form and
  the Older/Newest links carry `since=<cutoff>` (`flagsCutoffParam` / `parseFlagsCutoff`), so
  filter and page changes keep the same New flags and record nothing (QA-12); a malformed
  `since` starts a new visit. Opening the tab again (its tab link has no `since`) is the next
  visit. Each card's `inScope` is an active current-year Mapping for the Student: without
  one the name is plain text and "Show notes" is hidden, since both would 404 through
  `canAccessBlendedStudent`. `listFlagMentors` lists the Mentors on flagged Conversations for
  the filter. The fixture's feed flags
  are on Conversations older than each Mentee's latest entry, so no list or card fact changes.
- **Notes sanitiser (#445):** `sanitiseNotesHtml` in `src/lib/blended-learning-notes-sanitiser.ts`
  (server-only, `sanitize-html`) is the only path to `notes_html`: allowlist `p, h3, b, i, ul, ol,
  li, table, tr, th, td, br`, no attributes, no links (an `<a>` keeps its text), `strong→b`,
  `em→i`, script/style bodies dropped, other tags unwrapped (an editor's `tbody`/`colgroup` go),
  output with no text → `NULL`, input over 100 KB (UTF-8 bytes) → 422. The editor
  (`students/[id]/log/NotesEditor.tsx`, Tiptap StarterKit + TableKit, heading level 3 only, no
  link/underline/strike/code/blockquote/rule) sends untrusted HTML; table controls show from
  1024 px only.
- **E2E fixture schema:** `e2e/fixtures/migrations/20261022130000_add_blended_learning_schema.sql`
  mirrors those 10 db-service migrations exactly. The DB is reset once per run, so specs that
  write must use their own rows: Mentor C (`e2e-blended-mentor-c@test.local`) and
  `LOGGING_MENTEES` (one set per viewport) exist only for `blended-learning-log-entry.spec.ts`;
  Mentor C's `ACTION_ITEM_MENTEES` (with `EARLIER_ACTION_ITEMS`) exist only for
  `blended-learning-action-items.spec.ts`; Mentor C's `FLAG_MENTEES` exist only for
  `blended-learning-mentor-flags.spec.ts`. Those specs' new flags are the newest in the feed, so
  `blended-learning-flags-feed.spec.ts` compares cards without Mentor C's and counts them into
  "N new". Re-diff it with
  `patterns/mirror-db-service-schema-in-e2e.md` whenever PR #804 changes.
- **Links load script (#455):** `blended_learning_student_links` is filled outside the app by the
  operator script `npm run blended:import-links` (`runBlendedLinksImport` in
  `src/lib/blended-learning-links-import.ts`); there is no in-app editing. It reads the raw
  not-yet-ended Mapping rows (`currentBlendedMappingRowSql`, one row per Student), the existing links (`student_id = ANY($1::bigint[])`), and
  upserts `ON CONFLICT (student_id)` per changed Student only, so an unchanged re-run writes
  nothing. Non-`https://` values are skipped before the DB CHECK sees them; a value missing from
  the workbook keeps the stored one. `legacy_last_contact_on` is selected and written only
  with `--legacy-docs-dir`, which needs `--legacy-conversations` so a date never moves
  without its summary and items (Profile Doc HTML exports; date extraction in
  `src/lib/blended-learning-profile-doc-dates.ts`: the doc's latest dated conversation only).
  With docs, every matched Student is considered, so a stored Profile Doc link still gives a
  date when the workbook row has none; a Student with no link and no stored row gets no row.
  `legacy_conversation_summary` (db-service migration `20261027100000`, mirrored in e2e fixture
  `20261027100000_add_blended_learning_legacy_conversation.sql`) is selected and written with
  it, from `--legacy-conversations` (validation in
  `src/lib/blended-learning-legacy-conversations.ts`): the file's entry for a `dated` doc on
  that same date, NULL otherwise; an unreadable doc keeps it. The upsert names only the
  columns the run owns (fixed literals; values bound). The same run syncs that Student's
  **Profile Doc Action Items** (`blended_learning_action_items.from_profile_doc = true`,
  `conversation_id` NULL, `bl_action_items_source_check`: a Conversation XOR the Profile Doc;
  partial unique `bl_action_items_profile_doc_unique` on (student_id, text, owner)): insert
  missing ones open, keep matching ones (open or done), delete only open ones the file no
  longer lists (all open ones when the summary is NULL); three batched statements, the DELETE
  re-checking `status = 'open'`. An apply runs the reads, upserts and item sync in one
  `withTransaction`, so a failure part way rolls everything back; a dry run uses `query()`.
  Runbook: `patterns/load-blended-learning-links.md`.
- **Profile Doc entry on the Mentee pages:** `getMenteeDetail` adds a `kind: "profile_doc"`
  history entry (`legacy_last_contact_on`, the summary, every Profile Doc Action Item with its
  status, the Profile Doc URL) at its date, after the app's entries of that date; it needs a
  date and a summary or an item. It is history, never a Conversation: "Conversations (N)",
  Last Contact (still `legacy_last_contact_on`), list stats and first-conversation logic count
  only `blended_learning_conversations` rows. Its open items are in `openActionItems` with
  `source: "profile_doc"` and `agreedOn` = that date (meta "From Profile Doc · <date>"), and are
  ticked done from the log form through the normal save (`completeActionItems`). The detail page
  renders the entry like a Conversation (Summary, Action items with Open/Done, "Open Profile
  Doc"), admins read-only; the log page's Last Conversation panel shows it while it is the
  latest. Owner pills are a fixed `w-16` column (`ACTION_ITEM_ROW_CLASSES` in
  `ActionItemMeta.tsx`) so item text lines up whoever owns it.

## Blended Learning Supervisions (2026-11-12)

- `blended_learning_mentor_supervisions` (db-service `20261112120442`, LMS-owned, mirrored in
  `e2e/fixtures/migrations/20261112120442_add_blended_learning_supervisions.sql`, pg_dump-identical):
  `supervisor_user_id`, `mentor_user_id` (both `user` FKs, `<>` each other), `academic_year`,
  `started_at`, then the Mapping table's audit and lifecycle columns and CHECKs. One running row per
  (supervisor, mentor, year) (`blm_supervisions_active_pair_year_unique`, partial on
  `ended_at IS NULL`); rows are ended, never deleted. Read as `activeBlendedMappingSql` reads Mappings
  (period contains now). The Manage list and End take every link not yet ended (`ended_at IS NULL
  OR ended_at > now`): a future-dated link is listed and can be ended (at its `started_at`), and
  one given a future `ended_at` outside the app is listed with "ending on <date>" and End cuts it
  short. The team-lead INSERT's `ON CONFLICT` still matches the partial unique index (`ended_at IS
  NULL`).
- Read once per request in `getBlendedLearningAccess` (a Mentor's `supervisedMentorUserIds`);
  `listSupervisedMentors` (in `blended-learning-mentees.ts`) names them for the Flags tab's Mentor
  filter, and `listMentorCards` builds a team lead's Team cards from them (`menteeRows` takes an
  array of Mentor ids). Only Supervisions whose reportee still holds a live (not revoked)
  `blended_mentor` permission count (`liveBlendedMentorSql`, resolved by `permissionUserIdSql`), so a
  departed Mentor's Students drop out of the team lead's view. Written only by the Manage page's
  **Team leads** section (since 2026-11-18; the operator loader script was removed 2026-11-19):
  `src/lib/blended-learning-team-leads.ts`, `POST /api/blended-learning/team-leads` and
  `POST /api/blended-learning/team-leads/[id]/end`, both `manage`, with `assignment_source`/`end_source`
  `af_lms_manage_ui` and the admin's email in `assigned_by_email`/`ended_by_email` (`end_reason`
  `supervision_ended`). Add: both people must hold a live `blended_mentor` permission (Mappings alone
  do not count), checked inside the insert's transaction with their permission rows locked
  `FOR SHARE`, then `INSERT … ON CONFLICT … WHERE ended_at IS NULL DO NOTHING`; self-supervision is a
  422, a running pair a 409 (also when the insert hits db-service's
  `blm_supervisions_no_overlapping_periods` exclusion constraint, `23P01` with that constraint name:
  a racing add won, or the pair has a link given a future end, and then the message says "until
  <date>" from a lookup after the rollback; other errors, other constraints included, still throw).
  End: one `UPDATE … WHERE id = $1 AND academic_year = $2 AND (ended_at IS NULL OR ended_at > now)`
  setting `ended_at = GREATEST(started_at, now)` and the admin as ender (`ended_by_user_id` cleared,
  `ended_by_email`, `end_source`, `end_reason` overwritten for a link cut short), a 404 when nothing
  matched (an end already past is never touched; a pair ended and re-added meanwhile keeps its new
  row).
- Flags tab Mentor filter: for a team lead ("My students" or a reportee) it matches the Student's
  current active Mapping's Mentor (dropouts left out), not who logged the flagged Conversation; an
  admin's filter still matches the Conversation's Mentor.
- e2e: `BLENDED_SUPERVISOR` (one own Mentee, `SUPERVISOR_MENTEE`) supervises Mentor B and has an
  ended Supervision of Mentor A; `e2e/tests/blended-learning-supervisor.spec.ts` asserts on them.
  The Manage spec makes Mentor D lead Mentor C inside one test and ends it before finishing.

## Blended Learning Manage: Resources and Common Action Items (2026-10-27)

- **Tables:** db-service `20261027120000_create_blended_learning_resources_and_common_action_items`
  (branch `feat/bl-admin-manage`; deploy it before this code). `blended_learning_resources`
  (title ≤ 200, `^https://[^[:space:]]+$` url, `position` ≥ 1, `created_by_email` /
  `updated_by_email`, NULL only on the seeded Mentor Toolkit row; hard delete) and
  `blended_learning_common_action_items` (text ≤ 500, owner, `target_kind` `all|grade|mentor` with
  `target_grade` 12/13 or `target_mentor_user_id`, `created_by_email`, soft removal
  `removed_at` + `removed_by_email`). `blended_learning_action_items.conversation_id` is now
  nullable, `common_action_item_id` is new, `bl_action_items_source_check` requires exactly one of
  `conversation_id`, `common_action_item_id` and `from_profile_doc` (the Profile Doc carry-over's flag),
  and `bl_action_items_common_student_unique` is the partial unique index
  `(common_action_item_id, student_id) WHERE common_action_item_id IS NOT NULL`. Pushed rows use
  `position` 1. All reads and writes are direct SQL (`query()` / `withTransaction`), gated by
  `manage` (see `context/permissions.md`).
- **Resources:** `src/lib/blended-learning-resources.ts`. `listResources()` (`ORDER BY position,
  id`) feeds the Resources tab (`MentorResources`, no longer hard-coded) and the Manage page.
  Create appends at `MAX(position) + 1`; move locks every row `FOR UPDATE` and renumbers 1..n in
  the new order through `unnest(...) WITH ORDINALITY` (`movedOrder`); edit and delete are 404 for
  an unknown id. Validation (`validateResource` in the client-safe
  `src/lib/blended-learning-manage-input.ts`) → 422 `fieldErrors`.
- **Common Action Items:** `src/lib/blended-learning-common-action-items.ts`. A target reaches the
  Students of active current-year Mappings (`activeBlendedMappingSql`) filtered by the Mentee
  list's grade (`currentGradeLateralSql`, now exported from `blended-learning-mentees.ts` and used
  by `listMentees`), the Mapping's `mentor_user_id` or `student.student_id = ANY(target_student_ids)`
  ("Specific students": IDs pasted by the admin, split on whitespace / commas, deduped, kept as text
  so leading zeros survive; at most 1000) (`targetedStudentsSql`). `previewCommonTarget` (a POST, as
  ID lists can be long) counts them (the form's "Will be added to N students") and, for a students
  target, lists the pasted IDs not found and those found with no active Mapping (`unmatchedStudentIds`).
  The IDs are stored so Push again reaches the same list. `createCommonActionItem` inserts the item
  and materialises it in one transaction (`INSERT … SELECT … ON CONFLICT (common_action_item_id,
  student_id) WHERE common_action_item_id IS NOT NULL DO NOTHING`; open, except the JEE reminder
  for a Student already Filled, added done: see "Blended Learning JEE form"); a target with no Students (or
  an unknown Mentor, 23503) rolls back as a 422. `pushCommonActionItem` locks the item `FOR UPDATE`
  (removed → 404) and runs the same insert, so it adds only targeted Students who don't have it
  (done included) and a repeat adds 0. `updateCommonActionItem` updates the item and its rows
  `WHERE status = 'open'`; `removeCommonActionItem` soft-removes it and deletes its rows `WHERE
  status = 'open'`, keeping done ones. `listCommonActionItems` (items in force, newest first) adds
  open / done counts and `notYetAdded` (targeted Students without a row: what Push again adds).
- **Action-item queries audited for NULL `conversation_id`:** `getMenteeDetail` reads every row
  by `student_id` (no join) and now builds `openActionItems` from Conversation rows (as before)
  plus the rows with no Conversation: Profile Doc ones (`source: "profile_doc"`) and pushed ones
  (`source: "common"`, `agreedOn` = the IST date the row was inserted), newest date first;
  `groupBy` skips NULL `conversation_id`, so an open pushed row is in no Conversation's history; a
  done one (`completed_by_conversation_id` set) is listed after the items of the Conversation that
  ticked it, as `{ …, status: "done", source: "common" }` (`doneCommonItemsByConversation`), so the
  "done ones stay in their history" promise of Remove holds. `logEntry`'s tick `UPDATE … WHERE id = ANY($3) AND status = 'open' AND student_id = $4`
  ticks a pushed row like any other. A ticked id with no row left (removed while the Mentor's form
  was open) is skipped and the rest saves; only a missed id that still exists (done, or another
  Student's) is the 409.
  `insertActionItems` and the draft review read paths only touch Conversation rows; the links
  importer's Profile Doc sync and the e2e seed's Profile Doc rows only touch `from_profile_doc`
  rows. Nothing else in `src/`, `scripts/` or `e2e/` reads the table (no list counts, flags or
  exports).
- **UI:** `/blended-learning/manage` (`src/app/blended-learning/manage/`): `ResourcesManager`
  (add / inline edit / ↑ ↓ / remove after `ConfirmDialog`) and `CommonActionItemsManager` with
  `NewCommonItemForm` (who does it and the action item side by side on one line, as on the log form,
  stacked on a phone; 200 characters in the form and in `validateCommonItemEdit`, though the DB
  allows 500; target radio + Grade/Mentor select or Student IDs textarea, live preview with the unmatched IDs, confirm
  before push; 422 field errors go back inline). `useTargetPreview` returns `incomplete | counting |
  failed | ready` for the current target only (counting also covers the typing pause); a failed
  preview shows its `studentIds` field error (too many IDs, a token over 64 characters) or "Couldn't
  count students. …" with Retry, and Push is disabled while counting, failed or at 0 (an incomplete
  target keeps Push so the form's own checks show). After a push or Push again the section's status
  line says "Added to N students." from the response's `added` (0 included). Every change calls
  `router.refresh()`. The open items on the detail page and the log form show a "From program" tag
  (the UI name; code and DB keep "common") and "Added <date>" (`ActionItemMeta` `source="common"`);
  a done one shows struck through in its ticking Conversation's history with the same tag.
- **Known gaps (not built):** an admin edit while a Mentor's log form is open means the Mentor's
  tick completes the new wording (no version check); a create retried after a network error that
  the server had committed pushes a second item (no idempotency key).
- **E2E:** `e2e/fixtures/migrations/20261027120000_add_blended_learning_manage.sql` mirrors the
  migration (pg_dump-identical, seed row included). `blended-learning-manage.spec.ts` uses Mentor D
  (`BLENDED_MENTOR_D`) and `MANAGE_MENTEES` (G1, G2 mapped; G3 mapped by the spec to test Push
  again) and removes the Resources it adds, so later specs see only the Mentor Toolkit.

## Blended Learning Test Insights (2026-12-16)

- **Tables & migration:** db-service `20261217090000_add_blended_learning_test_insights` (mirrored in `e2e/fixtures/migrations/20261217090000_add_blended_learning_test_insights.sql`). Adds `ai_test_insight_requests.source` (`text NOT NULL DEFAULT 'ai_test_insights'`, CHECK `ati_requests_source_check`), drops `NOT NULL` on `ai_test_insight_requests.school_id` guarded by `ati_requests_school_required_check` (`source = 'blended_learning' OR school_id IS NOT NULL`), and adds `blended_learning_conversations.insight_request_id` (composite FK `(insight_request_id, student_id) -> ai_test_insight_requests(id, student_id)`, kind CHECK `bl_conversations_insight_request_check`, partial unique index `bl_conversations_insight_request_unique`).
- **Isolation & routes:** `/api/blended-learning/students/[id]/test-insights/{tests,requests,requests/[requestKey],requests/[requestKey]/summary,requests/[requestKey]/pdf}` use `withBlendedLearning` / `requireBlendedLearning` + `canAccessBlendedStudent` / `blendedStudentScope` and restrict all reads/writes to `source = 'blended_learning'`. The table is shared, so every physical-centre read names its source too (`physicalCentreRequestSql` in `src/lib/ai-test-insights-source.ts`, which also works before the `source` column exists); `FEATURE_PERMISSIONS.ai_test_insights` is unchanged.
- **Request creation (`src/lib/blended-learning-test-insights.ts`):** resolves `program_id` from the Student's current batch's active Program (`program.is_current`; 422 `no_current_program` if missing) and `school_id` from their newest current school enrolment (or `NULL`, never blocks). Snapshots the Student's newest 5 current-year `kind = 'conversation'` rows (`blendedNotesCopySql`: `session_date`, `areas_of_concern = null`, `immediate_actions` from `blended_learning_action_items WHERE conversation_id = conv.id`, `other_notes = summary`). The same-tests check matches only a usable one (below). A run of the other part of the LMS holds the Student's one slot: 409 `already_running_other_source`, either way round, without exposing details.
- **Log page & Save:** A Test Insight is *usable* when completed, not saved with a Conversation and requested since the Student's latest saved one (`USABLE_BLENDED_INSIGHT_SQL`, the one rule for the page, the save and the same-tests check). `loadBlendedLogTestInsight` returns `{ available: true, request, previous }` or `{ available: false }` on `42703`. The page can be behind the server (the browser's Back restores it without a request; another tab generated or saved), so the card reads `GET …/test-insights/requests` again when it opens, on focus, after a refused save and when Generate's answer is lost. The form sends the key it shows, `null` when it shows none, and nothing when it has no card. `logEntry` refuses a Conversation (409) while one is generating, or when the sent key is not the usable one; the form keeps what was typed and the next Save goes through. On `42703` a save without a key retries without the check. Attempts are untouched. `getMenteeDetail` joins linked Test Insight metadata onto Conversation history with `42703` fallback.

## Blended Learning Screener Feedback (2026-10-28)

- **Tables:** db-service `20261030120000_add_blended_learning_screener_feedback` (branch
  `feat/bl-screener-feedback`, stacked on `feat/bl-admin-manage`; deploy it before this code).
  `blended_learning_conversations.screener_used` (nullable boolean; a CHECK keeps it NULL on an
  Attempt) and `blended_learning_screener_feedback` (`student_id` UNIQUE, `conversation_id` with a
  composite FK to the same Student's Conversation, `mentor_user_id`, `helped_understand` and
  `more_comfortable` smallint 1–5, `inserted_at`). Conversations are append-only
  (`bl_conversations_immutable`), so `screener_used` is set in `insertEntry`'s INSERT or never.
- **Log form:** a Conversation (typed or saved from a draft; never an Attempt) ends with "Was the
  screener form used?" (`log/ScreenerQuestion.tsx`, unticked) only when
  `blended_learning_student_links.screener_url` is set. Ticked while
  `MenteeDetail.screenerFeedbackDue` (a link and no feedback row for the Student from any Mentor),
  it asks two required 1–5 radio groups (1 "Not at all", 5 "A lot"; copy in
  `students/[id]/screenerQuestions.ts`), listed as "Screener ratings" in the save bar's missing
  fields. The body carries `screenerUsed` only when asked and `screenerFeedback` only while the
  questions show (`logEntryPayload.ts`).
- **Save:** `logEntry` validates the shape first (`screenerFeedback` without `screenerUsed: true`
  → 422; ratings must be integers 1–5). Inside the transaction, before the Conversation's INSERT,
  `checkScreener` reads the link and whether feedback exists (only when an answer was sent). The
  link can change while the form is open, so a mismatch is not an error: an answer without a link,
  or no answer with a link, saves `screener_used = NULL` with no feedback. With a link, a tick with
  no ratings while due → 422 field errors; ratings once feedback exists → 409 with
  `fieldErrors.screenerFeedback`; else the feedback is inserted after the Conversation's parts
  (mentor = the mapped Mentor). A racing second insert hits `bl_screener_feedback_student_unique`
  (23505) and gets the same 409. On that 409 the form drops the questions and keeps the tick, so
  "Save" again records just `screener_used = true`. Any 422 field error no rendered field owns
  (`unshownFieldError` in `logEntryPayload.ts`) shows in the save bar, so none is silent.
- **Display:** `getMenteeDetail` LEFT JOINs the feedback by `conversation_id`; each Conversation
  has `screenerUsed` and `screenerFeedback`. The history shows a "Screener" section ("Screener form
  used", and the two ratings as `n / 5` on the Conversation that gave them) to Mentors and admins,
  read-only. The log page shows no past feedback.
- **E2E:** `e2e/fixtures/migrations/20261030120000_add_blended_learning_screener_feedback.sql`
  mirrors the migration (pg_dump-identical). `blended-learning-screener-feedback.spec.ts` uses
  Mentor C's `SCREENER_MENTEES` (J1–J4: one with a link, one without, per viewport) and
  `SCREENER_RACE_MENTEE` (J5), seeded after every other fixture Student so their phones don't move.

## Blended Learning JEE form (2026-11-10, JEE Form tab 2026-11-15)

- **Audience:** every Student in an active current-year Blended Learning Mapping (all
  programs). One exam is hard-coded: JEE Main 2027 = the `exam` row named "JEE Mains" +
  `exam_year` 2027 (`JEE_FORM_EXAM` in the client-safe `src/lib/blended-learning-jee-form-input.ts`).
- **Tables:** db-service #856 (branch `feat/bl-jee-form`; deploy all of its migrations before this
  code): `20261124122211_add_blended_learning_jee_form_updates`,
  `20261124142920_add_key_to_blended_learning_common_action_items`,
  `20261124143246_tie_jee_form_confirmation_to_same_student` and
  `20261124151706_tighten_blended_learning_jee_form_update_checks` (below). The first adds append-only
  `blended_learning_jee_form_updates` (latest row per Student + exam + year is the status, the
  rest is history; `filled` carries `application_number` and an optional
  `confirmation_document_id` → `lms_student_documents`; `not_filled` carries `reasons` (fixed
  codes, CHECK-listed; `other` needs `details`) and optional `details`), plus
  `blended_learning_mentor_flags.jee_form_update_id` (recipient `jee_form`, no Conversation;
  `bl_mentor_flags_source_check`) and `blended_learning_action_items.completed_by_jee_form_update_id`
  (a done item is completed by a Conversation XOR a JEE form update). Mirrored for e2e by
  `e2e/fixtures/migrations/20261124122211_add_blended_learning_jee_form_updates.sql`, with
  `20260528120000_add_lms_student_documents.sql`, `20261015120000_…exam_details.sql` and
  `20261019120000_…sessions_applied.sql` for the tables db-dump.sql predates (all pg_dump-identical),
  and `20261116090707_add_exam_password_ciphertext_and_reveals.sql` (db-service `20261116085521` +
  `20261116090707`: `application_password_ciphertext` and `lms_exam_password_reveals`).
  `20261124142920` adds `blended_learning_common_action_items.key varchar(64)` (CHECK
  `^[a-z][a-z0-9_]*$`, unique among active rows: `bl_common_action_items_key_unique … WHERE key IS
  NOT NULL AND removed_at IS NULL`) and keys the lowest-id active item whose text normalises to
  "jee form filling (reminder)" as `jee_form_reminder`; mirrored by
  `e2e/fixtures/migrations/20261124142920_add_key_to_blended_learning_common_action_items.sql`
  (pg_dump- and row-identical against the `.exs` on two scratch DBs, re-runnable).
  `20261124143246` makes `confirmation_document_id` a composite FK, `(confirmation_document_id,
  student_id)` → `lms_student_documents(id, student_id)` (same constraint name, backed by the new
  unique index `lms_student_documents_id_student_unique`), so an update's confirmation must be a
  document of the same Student; mirrored by
  `e2e/fixtures/migrations/20261124143246_tie_jee_form_confirmation_to_same_student.sql`
  (pg_dump-identical, re-runnable; `lms_student_documents` comes from the earlier
  `20260528120000` mirror).
  `20261124151706` rejects repeated `reasons` (`bl_jee_form_updates_reasons_unique_check`, via the
  IMMUTABLE helper `blended_learning_array_has_no_duplicates(anyarray)`) and replaces the non-blank
  `academic_year` check with the Mappings' strict `YYYY-YYYY` consecutive-years check
  (`bl_jee_form_updates_academic_year_format_check`); mirrored by
  `e2e/fixtures/migrations/20261124151706_tighten_blended_learning_jee_form_update_checks.sql`
  (re-runnable).
- **Write:** `POST /api/blended-learning/students/[id]/jee-form` (multipart) → `recordJeeForm` in
  `src/lib/blended-learning-jee-form.ts`, behind `record_jee_form` (a Mentor mutation: only the
  Mentor of the active Mapping, never read-only; Blended Learning Admins and LMS admins get 403 and
  see the form view only, with "Change status" disabled as "View only" but "Show password"
  working unless read-only) + `canAccessBlendedStudent`. Filled:
  `planExamRecordWrite` picks the Student's JEE Mains 2027 `student_exam_record` (PATCH), else
  takes over their older JEE Mains record of any other year or none, whatever number it holds
  (PATCH + `exam_year: 2027`; the newest by id should there be several; its score/rank/date fields
  are left as is), else POST only when the Student has no JEE Mains record at all. Until
  registrations are kept per year (af_lms#568), a new JEE form entry overrides the older
  registration, as the Exams tab does with one row per exam, so the form never leaves a Student
  with two JEE Mains records. A number held by any record other than that target (another exam's,
  or another JEE Mains record should there ever be two) is a 409 and is never moved (the DB
  Service's create upserts on student + number). The
  PDF (≤ 5 MB) goes through `uploadDocumentPages` + `createDocument` as document type
  `jee_main_confirmation` (labelled in the Documents tab by `documentTypeLabel`, not offered in its
  picker). The update (Mapping's Mentor/program/year, actor as `recorded_by_email`) then either
  raises the `jee_form` flag (comment = exam + reason labels + details) or ticks the Student's open
  Action Items whose Common Action Item holds the key `jee_form_reminder` (whatever its text; no id
  is hard-coded). **Save order (one transaction):** a per-Student
  `pg_advisory_xact_lock(hashtextextended('blended_learning_jee_form:<studentId>', 0))` (serializes
  two tabs) → `lockMappingInScope` (out of scope → 404 before any KMS/S3/DB Service write) →
  latest update → for Filled, `writeApplication` (NVS-only/403, plan/409, KMS, PDF, exam record;
  its reads on the transaction client; a refusal rolls back with the same status) → append the
  update + flag/tick → commit. The lock is held across those HTTP calls (accepted). Left as is: if
  the insert/commit fails after the exam record write, the record keeps the new number/password
  while the tab shows the old status (the PDF is still withdrawn); saving again repairs it. A
  same-form re-save still runs `writeApplication`, which sends nothing while the record holds the
  number shown (it writes the record again if it was removed elsewhere). E2E: the JEE spec holds
  the lock, ends the Mapping, and expects 404 with no stub write. Re-saving the same values
  (no new PDF, no password typed) appends nothing (200), but a Filled re-save still ticks an open
  reminder, done by the latest update. For Filled, "the same" compares with the number the tab
  shows (`shownNumber`: the exam record's as it was before the save, else the latest update's), so
  re-saving the form after an Exams tab edit is no change (200, ticks), a different number is a
  change (201, the record patched), and a typed password with the number shown keeps the PDF; the POST's `form` is read after the save, so the tab's
  "Reminder" line shows Done. A typed password can't be compared with the saved ciphertext, so it
  always counts as a change (201, a new update that keeps the PDF). A failed DB Service/S3 call is
  a 502 and withdraws the stored PDF.
- **Sessions applied (2026-11-24; Session 2 hidden 2026-12-07):** Filled also takes one multipart
  `sessions` entry per JEE Main session applied for (`JeeFormEditor`, worded as the Exams tab's
  "Sessions applied"; at least one, 422 `fieldErrors.sessions` in the browser and on the server).
  Since 2026-12-07 `SessionChoices` renders checkboxes only for `JEE_FORM_OFFERED_SESSIONS`
  (`[1]`, hiding Session 2 until its registration opens; adding `2` back turns it on again), while
  `draftFrom` keeps every saved session in `JEE_FORM_SESSIONS` (`[1, 2]`) so a saved Session 2 is
  sent again and preserved on save, and saved displays (row summary, panel, Mentee status line)
  still show it. `validateJeeForm` parses them (text or numbers) through the Exams tab's exported
  `canonicalizeSessions` (`exam-records-payload.ts`: deduped, sorted, only
  `examSessionsFor("JEE Mains")` = [1, 2]); Not filled ignores them and never touches the record.
  They live only on the JEE Mains 2027 `student_exam_record.sessions_applied` (no column on
  `blended_learning_jee_form_updates`, no migration; history entries carry none): the plan's
  POST/PATCH always sends `sessions_applied` (`createExamRecordWithoutPlaintext` /
  `patchExamRecordWithoutPlaintext` name the key), and `planExamRecordWrite` patches the 2027 record
  when the number or the sessions differ (compared sorted, once each). A 2027 row the Exam Data
  Tab marked not applied is patched to applied (never a second row), and a patch that flips the
  row or changes its sessions also sends `application_status: "applied"` and the cleaned
  `session_not_applied` (#633, §1). A Filled re-save whose
  sessions differ from the record's before the save (`savedSessions`; null without a 2027 record)
  counts as a change, like a typed password: the record is patched and a new update recorded (201,
  keeps the PDF, ticks). Number, sessions and password all unchanged: no DB Service write (200,
  still ticks). Read: `listSavedRecords` returns them as `JeeFormView.sessionsApplied` (sorted, []
  without), which pre-fills the checkboxes and shows read-only for Filled in `JeeFormPanel`
  ("Sessions applied: Session 1, Session 2"), the tab's row summary and the Mentee page's status
  line (`JeeStatusDetail`: "Sessions 1, 2"). Status-only (team lead) views never carry them.
- **Exam-portal password (write-only, optional):** Filled takes an optional `password` (trimmed,
  ≤ 255). Leaving it blank keeps any saved password on a 2027 record (neither password key is sent
  on a create or a 2027 patch, as the Exams tab's "keep"), and when taking over an older-year
  record (`plan.kind === "patch"` with `examYear`) clears both password columns
  (`application_password: null`, `application_password_ciphertext: null`) so the old registration's
  password isn't kept for 2027, then confirms from Postgres (`confirmPasswordCleared`: both columns
  `IS NULL`, never selecting either value; 502 on failure). A typed password is encrypted with
  Aman's `encryptExamPassword` (KMS, bound to the Student) before anything is written, sent as
  `application_password_ciphertext` with the plan's POST/PATCH (or a PATCH of its own when the
  number and sessions are unchanged) together with `application_password: null`, which clears any
  legacy plaintext as the Exams tab does, then read back from Postgres (`confirmCiphertextStored`:
  this ciphertext AND `application_password IS NULL`, the legacy value never selected) because an
  old DB Service drops the unknown key with a 2xx; a record still holding a plaintext there is a
  502. A KMS failure is a 502 before any write. Page data carries only `JeeFormView.passwordSaved`
  (ciphertext IS NOT NULL on the applied 2027 record; a not-applied row counts as none, #632), never
  the password or the ciphertext. Filled is
  refused (403, `isPmuOnlyStudent`) for a JNV NVS-only Student with or without a password before
  any KMS, S3 or DB Service write; Not filled still works.
- **Reveal:** `POST /api/blended-learning/students/[id]/jee-form/password` (`reveal_exam_password`:
  not read-only, Mentor or admin, as the Exams tab needs edit rights; a read-only account gets 403
  before anything is decrypted or logged, and `JeePasswordReveal` renders "Show password" disabled
  as "View only" from the tab's `canReveal`; `Cache-Control: no-store`) → `revealJeeFormPassword` in
  `src/lib/blended-learning-jee-password.ts`: `canAccessBlendedStudent` (404 `Not found` otherwise,
  as the form's save and confirmation answer: a Mentor, team leads included, only their own Mentees,
  never a supervised Mentor's; admins any mapped Student; the read-only 403 comes first, from the
  guard), not JNV NVS-only (403), the applied 2027 record's
  ciphertext (404 `No password saved` without one, or when the row is not applied, #632), `decryptExamPassword`, then Aman's `recordExamPasswordReveal` (viewer
  email + BL role) before the password is returned; a failed log is a 500 and no reveal. The Exams
  tab's `exam-records-gate` can't be used here (it denies Blended roles). UI: `jee-form/JeePassword.tsx`.
- **Never the plaintext:** no read selects the legacy `application_password` (no `SELECT *`; the
  read-backs only test it IS NULL; a record holding only legacy plaintext counts as no password
  saved), and the only value ever written to it is null, alongside a new ciphertext or a takeover
  clear; `createExamRecordWithoutPlaintext` / `patchExamRecordWithoutPlaintext` in
  `src/lib/db-service-exam-records.ts` send named fields only (number, year, sessions, ciphertext
  or null on PATCH, and the legacy key only as the literal null) and never
  read the DB Service's response body (it contains the legacy password); failures log the status
  only. Nothing logs a password or ciphertext (error names only). E2E encrypts against a fake KMS in
  the DB Service stub (`EXAM_PASSWORD_KMS_ENDPOINT`, e2e only; in production only a localhost
  endpoint is honoured, see `context/student-addition.md`).
- **Current number from the exam record:** for a Filled current status, the tab's rows, the
  Student's form (the POST's `form`, `getJeeForm`) and the Mentee page's status line show the
  application number of the Student's JEE Mains 2027 `student_exam_record` (`listSavedRecords`, one
  read with `passwordSaved` and `sessionsApplied`: `DISTINCT ON` the Student, the first record with a
  non-blank number, `bool_or` over a window for the ciphertext; named columns only, never
  `application_password`), so an Exams
  tab edit shows here. Without a 2027 record, or one with a blank number, they show the number the
  update recorded (not "—": Filled was recorded with that number, and blanking it would hide it).
  Not filled shows no number. Earlier updates (history) keep the number recorded at the time; the
  updates table stays the record of who recorded Filled / Not filled and when. Team leads'
  status-only rows still never read the exam record or carry a number.
- **Read/UI:** the JEE Form tab `/blended-learning/jee-form` (`view_list`) reads `listJeeFormRows`:
  the Students with an active current-year Mapping (a Mentor's own; a team lead's own and their
  reportees', the latter `viewOnly` with the status only from a separate status-only read; every
  Mentor's for an admin),
  then every Student's updates in one query (`row_number()` per Student, newest 20) and their
  reminder items in another. The client list (`jee-form/JeeFormTab.tsx`) shows counts, a status
  filter and rows that open in place to `JeeFormPanel` / `JeeFormEditor`; saving updates the row
  and counts from the POST's `form` (a `viewOnly` row never opens). URL params: `status`, `mentor`
  (admins, team leads), `student` (open row,
  scrolled to on arrival), written with `history.pushState` / `replaceState`. The Mentee page shows
  `JeeFormStatusLine` (from `getJeeFormLine`: by `blendedStudentScope`, the whole form or, view
  only, the status alone) linking to `?student=<id>`; it renders without the data
  when the read fails, and so does the tab.
- **Reminder rule:** `src/lib/blended-learning-jee-reminder.ts` finds the reminder by its key
  (`JEE_FORM_REMINDER_KEY = 'jee_form_reminder'`, bound as a parameter, never by text):
  `jeeReminderMatchSql` (`common.key = $n`, for joining an Action Item to its Common Action Item:
  `tickReminder`, `listReminderItems`, `jeeReminderItemIds`, `getMenteeDetail`'s `jee_reminder`,
  `materialise`) and `activeJeeReminderSql` (`key = $n AND removed_at IS NULL`, for the reminder
  itself). The key is hidden: the Manage page never shows, sets or edits it, and
  `updateCommonActionItem` writes text and owner only, so a rename keeps it. `createCommonActionItem`
  gives a new item the key when its text is the reminder's (`isJeeReminderText`, case and spacing
  aside) and no active item holds it, so a removed and re-created reminder is linked again; an item
  with the reminder's text created while another holds the key is an ordinary one. (Two such
  creates at the same moment: the second hits the unique index, a 500; accepted as unlikely.)
  `getMenteeDetail` marks the open item `jeeReminder`, so the Mentee page and the log form show a
  "Fill in JEE tab" link instead of a tick; `completeActionItems` (the only manual tick path, used
  by the log form and draft saves) answers 409 when a ticked id is the reminder. Only the JEE form
  ticks it, so it must never be left open for a Student already Filled: a Filled save or re-save
  ticks an open one, and `materialise` in `blended-learning-common-action-items.ts` (first push and
  Push again; the only path that creates pushed rows: a new Mapping gets nothing until Push again)
  adds it done for a Student whose latest JEE Mains 2027 update is Filled
  (`latestFilledJeeUpdateSql`: `completed_by_jee_form_update_id` = that update, `completed_by_email`
  = its `recorded_by_email`, `completed_at` = now), open for everyone else; every other Common
  Action Item is added open as before. It is never unticked. (Renaming another Common Action Item
  to the reminder's text doesn't make it the reminder: it has no key.)
  `GET …/jee-form/confirmation` redirects to a 5-minute presigned GET (anyone who can view the
  Mentee). The Flags feed shows `jee_form` flags as "JEE form (program team)": `listFlags` and
  `listFlagMentors` LEFT JOIN the Conversation and the JEE form update and COALESCE Mentor,
  program and date; `getMenteeDetail` reads Conversation flags only.
- **E2E:** Playwright now starts `e2e/helpers/db-service-stub.mjs` (port 3902) and points
  `DB_SERVICE_URL` at it, so no spec reaches a real DB Service; it writes `student_exam_record` /
  `lms_student_documents` as the DB Service does and lists requests at `/__requests`.
  `blended-learning-jee-form.spec.ts` (the tab, the status line and the reminder rule) uses Mentor
  C's `JEE_FORM_MENTEES` (K1–K5, seeded last, with
  the reminder pushed to them, K2's yearless JEE Mains record taken over with a new number and
  password, K4 saved Filled without a password, and K5's 2026 record with ciphertext taken over
  without a password to clear it). `blended-learning-jee-reminder.spec.ts`
  (a push and Push again to a Filled / Not filled / not-recorded mix; a reminder left open for a
  Filled Student ticked by a re-save; a renamed reminder still ticked while an un-keyed twin with
  its text isn't; a removed reminder created again gets the key) uses `JEE_REMINDER_MENTEES` (L1–L7,
  seeded with no Mapping): it borrows the fixture reminder's key (the fixture seeds it with
  `JEE_REMINDER_KEY`) and gives it back, maps them to Mentor C, then removes its Common Action
  Items and ends those Mappings (`ended_by_email` `e2e-cleanup@example.com`). E2E has no S3, so the PDF upload is route-tested only.
- **Not built:** a write-only encrypted application password (the panel leaves a row for it), other
  exams, any import or prefill, per-year JEE Mains registrations (af_lms#568: until then the form
  overrides the older record). The Exams tab keeps one record per exam, so a Student with both a
  yearless and a 2027 JEE Mains record (which the form no longer creates) shows only one there.

## AI Test Insights tables (#550; e2e mirror #554, 2026-11-27)

- **Ownership (ADR 0015):** db-service owns the DDL (PR #884, migration
  `create_ai_test_insight_tables`) and exposes no API for these tables. The LMS
  reads and writes `ai_test_insight_requests`, `ai_test_insight_sessions` and
  `ai_test_insight_session_note_audits` through its own Postgres boundary (`query()` /
  `withTransaction()`, `$n` placeholders), never through a DB Service HTTP call. AI Mentorship Guide
  updates only a request's progress (state, Item link, times, outcome code) and owns the
  `acad_mentorship_*` tables; the LMS only reads its Items and Item File rows.
- **What the database enforces:** one `queued`/`running` request per Student
  (`ati_requests_active_student_unique`; a second insert is a unique violation), lifecycle CHECKs on
  requests and sessions, the composite FK `(inference_item_id, student_id)` onto
  `am_items_id_student_unique` (the Item is the same Student's), and append-only Session Note audits
  (trigger `ati_session_note_audits_immutable`, `23514`). Times are `timestamp(0)` UTC: write and
  compare with `now() AT TIME ZONE 'UTC'` and set `updated_at` yourself (no trigger).
- **E2E fixture schema:** `e2e/fixtures/migrations/20261127120000_add_ai_test_insights_schema.sql`
  mirrors, idempotently and pg_dump-identically, db-service `20260616100000_create_academic_mentorship_tables`
  (all 15 `acad_mentorship_*` tables plus its seeded `global` runtime-settings row),
  `20260616173000_allow_scoring_status_in_eval_run_benchmarks` and
  `create_ai_test_insight_tables`, read from `origin/feat/issue-880-ai-test-insights-tables`.
  It seeds no Insight Request or Session rows. Re-diff with `patterns/mirror-db-service-schema-in-e2e.md`
  whenever db-service PR #884 changes.
- **Listed Students (#555):** the one rule for "which Students AI Test Insights is for" is
  `listedStudentRowsSql(firstParam)` in `src/lib/ai-test-insights-students.ts`, a subquery of
  `(student_id, user_id, centre_id, program_id, grade)` rows: `centre_students` for
  `CURRENT_ACADEMIC_YEAR`, Grade 11 or 12, an active centre whose Program is not JNV NVS,
  `student.status IS DISTINCT FROM 'dropout'`, and `LOWER(BTRIM(student.stream))` in
  `ENGINEERING_STREAM_VALUES` (`engineering`, `engg`, `pcm`; exported from
  `src/lib/student-support-rules.ts`, the exam-stream normaliser). A blank stream is **not**
  listed, unlike the Student Report's `studentExamStream`, which defaults blank to engineering.
  A Student on two centres' rosters gives two rows: `listAiTestInsightsStudents(centreIds)` groups
  by Student (lowest Grade if two), orders by Grade, then name, and adds each Student's counts
  (below). Later slices reuse the same subquery for Student access.
- **Insight counts (#556):** `readAiTestInsightsCounts(studentIds)` in
  `src/lib/ai-test-insights-counts.ts` is the one read of "how much attention a Student has had";
  the Tab uses it now and the Student page reuses it, so the two never disagree. It makes two
  `query()` reads keyed by `student_id = ANY($1::bigint[])`, across all academic years:
  1. `ai_test_insight_sessions WHERE state = 'submitted'` → `insightSessionsCompleted` (count) and
     `lastInsightSessionDate` (`TO_CHAR(MAX(session_date), 'YYYY-MM-DD')`);
  2. `ai_test_insight_requests WHERE state = 'completed'` → `testInsightsGenerated` (count).
  Drafts and requests in any other state are not counted. A Student with no rows gets 0, 0 and
  null; a failed read throws, and the list route answers 500 (never zeros). The Tab's search (name
  or Student ID) and Grade filter run in the browser on the loaded list.
- **Student access and the Student card (#557):** Student access reads the Student's listed rows
  with the same `listedStudentRowsSql` joined to `centres` and `school` (`WHERE student_id = $1`,
  one row per listing centre, lowest id first), then filters by the user's list scope (see
  `context/permissions.md`). `readAiTestInsightsStudentCard(context)` in
  `src/lib/ai-test-insights-student-card.ts` reads name, `student.student_id`, `user.gender`,
  `student.category`, `student.stream` (blank → null, shown as a dash) and Batch = distinct names
  of the Student's current batch enrollments (`enrollment_record` `group_type = 'batch'`,
  `is_current`, `group_id = batch.id`) whose `batch.program_id` is the context's Program; Grade
  comes from the context, and the session values from `readAiTestInsightsCounts`. Null when the
  Student is gone (page → not found).
- **Performance card (#558):** no new read. The Student page's client card asks the existing
  Student Report endpoint (`/api/quiz-analytics/[udise]/student-report`, gate and data unchanged)
  with `school.udise || school.code`, the context's Grade, `PROGRAM_ID_TO_LABEL[programId]` and
  `student=<user.id>` (the warehouse's `enrollment_user_id`), and shows only the score graph and
  the per-test table. It lists every test the report lists; limiting to Major, Full Syllabus and
  Mock is the test picker's job.
- **Test picker (#559):** `readAiTestInsightsTests(userId)` in `src/lib/ai-test-insights-tests.ts`
  (server-only, BigQuery, parameterised, no cache) reads `fact_student_test_results_overall` with
  `enrollment_user_id = @userId` (the Student's `user.id` from Student access), `section =
  'overall'`, `test_format IN UNNEST(@formats)` (`AI_TEST_INSIGHTS_TEST_FORMATS`: Major, Full
  Syllabus, Mock — never Part or Chapter), `academic_year = CURRENT_ACADEMIC_YEAR`, `start_date` on
  or after that year's 1 April (`academicYearStart`), `test_id IS NOT NULL` and `SUBMITTED_ONLY`
  (`has_quiz_ended IS NOT FALSE`: unknown counts as submitted). It groups by
  `CAST(test_id AS STRING)` with the newest sitting date and orders by date then id, both
  descending, casting the id and date to strings; the reader only maps those rows (since PR #573
  it no longer repeats the null-id drop, grouping, format filter or order in JS). The unit test's
  fake warehouse applies each of those SQL clauses only when the read has it, so dropping one
  fails a test. Served by `GET /api/ai-test-insights/students/[studentId]/tests`;
  the Student page reads it once for the picker and the Student card's Newest test line.
- **Insight Requests (#560):** the LMS **writes `ai_test_insight_requests` directly** (ADR 0015),
  only through `src/lib/ai-test-insights-requests.ts` (server-only). Reads `latestRequest(studentId)`
  (newest by `requested_at`, then `id`) and `requestByKey(studentId, requestKey)` (`WHERE
  student_id = $1 AND request_key = $2`, so another Student's key is null) return one view shape,
  `InsightRequestView` in `ai-test-insights-shared.ts`: `requestKey`, `state`, `outcomeCode`,
  `selectedTestIds`, `requestedAt` / `finishedAt` (`to_char(… 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`, so
  no layer reads the UTC `timestamp(0)` as local time) and `requestedByName` (the requester
  `user`'s name, else their email). `createRequest` keeps the PRD's step order in comments: (1) a
  `queued`/`running` request → `already_running` with it; (2) same tests (#567, below); (3) not
  configured; (4) `withTransaction`: close a stalled request (#566), then insert — a `23505` on
  `ati_requests_active_student_unique` returns `already_running` with the winner; (5: later)
  deliver. The insert writes a server `randomUUID()` key, the Student context's `school.id` and
  `programId` (the page's `centre` if it lists the Student, else the lowest centre),
  `CURRENT_ACADEMIC_YEAR`, `requested_by_user_id`, `selected_test_ids` as sent (newest first,
  `$7::jsonb`), `notes_snapshot` (the notes copy, #579 below; `'[]'` until then), `state 'queued'` and `requested_at` / `inserted_at` /
  `updated_at` = `now() AT TIME ZONE 'UTC'`. The actor's User is `user_permission.user_id`, else
  the lowest-id `user` with the same email (`actorUserId` in `src/lib/actor-user.ts`, which
  `getAcademicMentorshipActorUserId` also uses since the PR #573 review); neither → 409 `no_linked_user`. The Student page reads
  `latestRequest` on the server (no "page data" route). E2E: `readInsightRequests` and
  `markInsightRequestRunning` in `e2e/helpers/ai-test-insights-fixtures.ts`.
- **Same tests again (#567):** step 2 of `createRequest`, after the already-running check and
  before the not-configured check: unless the body says `generateAgain: true`, it reads the
  Student's newest `completed` request `WHERE student_id = $1 AND state = 'completed' AND
  selected_test_ids @> $2::jsonb AND selected_test_ids <@ $2::jsonb` (each array holds the other:
  the same ids in any order, as the ids are distinct) `ORDER BY requested_at DESC, id DESC LIMIT 1`,
  and if there is one
  returns `existing` with it — route 200 `{ outcome: "existing", request }`, nothing written, no
  wake or enqueue, even where generation is not configured. `no_data` and `failed` rows never
  count. With `generateAgain: true` the step is skipped and a new row is inserted; the earlier
  completed row is not touched. On the card, Generate reads "Generate again" while the ticked set
  equals the shown `completed` request's set and opens a confirmation (`Modal`, "Generate again?")
  first; an `existing` answer shows that request with "An AI Summary for these tests already
  exists". E2E "AI Summary" uses a second, stale tab of the Teacher to get an `existing` answer.
  Order is not compared because the picker lists tests by their newest sitting: after a re-sit the
  same tests come in another order than the stored one (still stored as sent, newest first at the
  time). Before the final checks the step used jsonb `=`, so that order made a new request with no
  confirmation; the route test and the e2e "same tests sent in another order" cover it.
- **Stall rule (#566):** a `queued` or `running` request whose `requested_at` is 20 minutes old or
  more is shown as `failed` with `outcomeCode: "timed_out"`. The rule lives in one place,
  `insightRequestAsShown(view, nowUtc)` in `src/lib/ai-test-insights-requests.ts`, and `toView`
  applies it to every read (`latestRequest`, `requestByKey`, the already-running check), so every
  route and the Student page agree. The clock is the database's: each view read also selects
  `read_at` = `(now() AT TIME ZONE 'UTC')::timestamp(0)`, rounded to the second as the
  `timestamp(0)` `requested_at` is stored (`to_char` truncates, the column rounds; a truncated
  clock read a request made in the same second as one second in the future, so a request
  back-dated by exactly 20 minutes still read in progress). A read never changes the row. Only the
  next Generate closes a stalled row: `createRequest` counts only a fresh in-progress request as
  `already_running`; otherwise, in the insert's transaction, it runs `UPDATE … SET state =
  'failed', outcome_code = 'timed_out', finished_at, updated_at (UTC) WHERE student_id = $1 AND
  state IN ('queued', 'running') AND requested_at <= <rounded UTC now> - interval '20 minutes'`
  before the insert. The re-delivery claim adds `AND NOT (<same stall condition>)`, so a stalled
  request is never woken or enqueued again (the status route also sees it as `failed`). A late
  generator result on a stalled row nobody retried is accepted (AI Mentorship Guide updates `WHERE
  state IN ('queued', 'running')`), so the row reads `completed`. E2E `backdateInsightRequest`
  moves `requested_at` back by N minutes.
- **Requests ended without an AI Summary (#561):** `no_data` and `failed` rows carry
  `outcome_code`; the card turns it into words with `outcomeMessage(code)` in the client-safe
  `src/lib/ai-test-insights-outcomes.ts` (the PRD table; any other code, or none, reads "Something
  went wrong while writing the AI Summary."). "Try again" posts the ended request's
  `selectedTestIds`, in their stored order, with `generateAgain: true` to the same create route,
  so it is always an ordinary new `queued` row: never the `existing` answer, even when an earlier
  completed request has the same tests (PR #573 review: after a failed "Generate again" it used
  to show that earlier AI Summary and write nothing). A row that really ended is never updated
  by the LMS; a stalled one (#566, still `queued`/`running` in the table) is closed `timed_out`
  by that insert's transaction. E2E `endInsightRequestWithoutSummary`
  ends a row as AI Mentorship Guide does (`WHERE state IN ('queued', 'running')`, UTC
  `finished_at` / `updated_at`, `started_at` kept or set); `readInsightRequests` also returns
  `outcomeCode` and `finishedAt`.
- **Status route and re-delivery (#563):** `GET /api/ai-test-insights/students/[studentId]/requests/[requestKey]`
  reads `requestByKey` after Student access (a read), so another Student's key is 404, and answers
  `{ request }` (`AiTestInsightsRequestStatusResponse`). It is the one read with a side effect: for
  `student.canEdit` and a `queued` request it calls `redeliver(requestKey)`, one of the three updates the PRD lets
  the LMS make after insert (with `enqueue_rejected` and the stall close): `UPDATE … SET
  updated_at = now() AT TIME ZONE 'UTC' WHERE request_key = $1 AND state = 'queued' AND not stalled (#566) AND updated_at
  <= now() AT TIME ZONE 'UTC' - interval '30 seconds' RETURNING request_key`. Only a returned row
  delivers (5 s per call), so two polls inside 30 s make one enqueue call; a rejection marks
  `enqueue_rejected` with the same `state = 'queued'` guard. Not configured → no claim. The route
  re-reads the row after a delivery; any error in the side effect is logged and the answer stays
  `{ request }`. E2E `backdateInsightRequestUpdate` moves `updated_at` back; `readInsightRequests`
  also returns `startedAt`. The fake generator claims (`WHERE state = 'queued'`) and ends
  (`WHERE state IN ('queued', 'running')`) rows as AI Mentorship Guide does, in UTC with `updated_at`.
- **Wording (11 Dec 2026):** users see "Summary", not "AI Summary", with the muted `AI_GENERATED_NOTE` line by the card heading and in an opened History entry. The notes below keep the older name.
- **AI Summary text and the artifact reader (#564):** `GET .../requests/[requestKey]/summary` gates
  Student access first (a read, so viewers read it), then `requestByKey`: 404 unless the request is that
  Student's and `completed`. `readTestInsightText` in `src/lib/ai-test-insights-artifacts.ts`
  (server-only) finds the file with one `$n` read, `ai_test_insight_requests r JOIN
  acad_mentorship_inference_item_files f ON f.item_id = r.inference_item_id WHERE r.student_id = $1 AND
  r.request_key = $2 AND f.file_kind = $3 AND r.state = 'completed' ORDER BY f.id DESC LIMIT 1`
  (`report` for the text; `report_pdf` is the PDF's kind) — no row is 404. The key must start with
  `{AI_TEST_INSIGHTS_S3_PREFIX}/{APP_ENV}/items/{item id}/` and hold no `.` or `..` segment, or the route
  answers 502 without reading it; the reader's own S3 client (`AI_TEST_INSIGHTS_S3_*` read-only key,
  path-style only with the local endpoint override) then `GetObject`s it, 502 on a store error, an empty
  body or more than 1 MB (by `ContentLength`, then by the bytes read). Not configured → 503
  `not_configured`. Answers `{ markdown }` (`AiTestInsightsSummaryResponse`) with `no-store`; it writes
  nothing and never wakes or enqueues. Logs: request key, `student.id`, reason, error name — never the
  text, a key or a name. Route tests mock S3 with `aws-sdk-client-mock`. In e2e the fake generator's
  complete writes the Session, Item and two Item File rows; `readInsightRequestItem` reads them back, and
  `removeInsightRequestsMadeBySpecs` / `removeAiTestInsightsFixture` remove the fake's Items and Sessions
  (marked `config_snapshot_json = '{"fake_ai_mentorship_guide":true}'`; Item Files cascade). Persona Users
  now carry the persona's name as `first_name`, so the card shows "Asked for by E2E ATI Teacher".
- **AI Summary PDF (#565):** `GET .../requests/[requestKey]/pdf` gates like the summary route (Student
  access, then `requestByKey`; 404 unless that Student's and `completed`). `presignTestInsightPdf` in
  `src/lib/ai-test-insights-artifacts.ts` finds the `report_pdf` file with the same `$n` read (no row →
  404), applies the same folder check (502, nothing signed), then `getSignedUrl` on the reader's own
  client with `expiresIn: 60` and `ResponseContentType: application/pdf` +
  `ResponseContentDisposition: attachment; filename="ai-summary-{student.id}-{YYYY-MM-DD}.pdf"` (the
  request's date in India, `aiTestInsightPdfFileName` in `src/lib/ai-test-insights-shared.ts`; never a
  name). Answers 302 with `Cache-Control: no-store` and the same `Content-Disposition`; 503
  `not_configured`; 502 when signing throws. No bytes pass through the LMS, nothing is written, no wake
  or enqueue. Logs: request key, `student.id`, reason, error name — never a key, the URL or a name.
  Asked with `Accept: application/json` it answers 200 `{ url }` (`AiTestInsightsPdfResponse`,
  `no-store`) with the same presigned URL instead of the 302; a browser visit (a new tab) still
  gets the 302. The link (`DownloadPdf` in `TestInsightSummary.tsx`, moved out of
  `AiTestInsightsSummaryCard.tsx` in #577) carries `data-no-leave-guard` (`NO_LEAVE_GUARD_ATTR`) so
  `useNotesNavigationGuard` skips it, and handles a plain click in script: one JSON ask, then starts
  the download in a hidden `<iframe>` pointed at the presigned URL (removed after 60 seconds), which
  the store answers as a download, so the top window never navigates, an armed `beforeunload` leave
  guard never fires, and the route is called once per download. Any other answer keeps the Student page and shows a `RetryAlert`: 503 `not_configured` → "The PDF can't be
  downloaded here: AI Summary reading is not set up in this environment.", 404 → "The PDF of this AI
  Summary could not be found.", anything else or a network error → "The PDF could not be downloaded.
  Please try again.". A modified click (new tab or window) is left to the browser. E2E moves the
  `report_pdf` key out of the Item folder (502) and back, then Retry downloads.
- **Session Notes drafts (#551 slice #574, 2026-11-27):** `src/lib/ai-test-insights-session-notes.ts`
  (server-only) is the only reader and writer of `ai_test_insight_sessions`; it does not import the
  Insight Request module. `readOwnDraft(studentId, authorUserId)` is the one draft read (`state =
  'draft'`, author = the caller), so a draft reaches nobody but its author. `saveSessionNotes({ mode:
  "draft", … })`, one `withTransaction` per save: `expectedRevision` 0 inserts at revision 1 with the
  Student context's School and Program (the page's `centre`), `CURRENT_ACADEMIC_YEAR` and the acting
  User — unless all three text fields are blank (nothing written, revision 0); a hit on
  `ati_sessions_author_student_draft_unique` is `stale` with the existing draft's revision, not a 500.
  1+ updates `WHERE student_id = $1 AND author_user_id = $2 AND revision = $3 AND state = 'draft'`
  with `revision + 1` and `updated_at`; zero rows is `stale` with the caller's current draft revision
  (0 when none). Text is stored as typed, a blank field as null; no audit row. Routes:
  `GET …/students/[studentId]/sessions` (view; 200 `{ timeline: [], draft, notesAccess }`, `no-store`;
  `notesAccess` `write` / `no_linked_user` / `read`, draft read only for an `edit` caller with a User;
  `timeline` is the History timeline since #576, below) and `PUT …/sessions/draft` (edit; 200 `{ revision }`, 409
  `{ code: "stale", currentRevision }`, 422 `{ error, field }`). Both open through
  `src/lib/ai-test-insights-student-routes.ts` (`withAiTestInsightsStudent` /
  `withAiTestInsightsStudentWrite`: Student access with `centre`, then body 422, then the shared
  `actorUserId` lookup 409 `no_linked_user`; a 500 logs only `student.id` and the error name), which
  Generate's create route now uses too. Labels, the 2,000-character limit, `validateSessionNotes`
  (draft and final rules), `parseSessionNotesRequest`, URL builders and types live in
  the client-safe `src/lib/ai-test-insights-session-notes-rules.ts`. E2E: seeded sessions carry
  `other_notes = 'e2e-ati-fixture'`; `readInsightSessions` / `readSessionNoteAudits` read rows back and
  `removeInsightSessionsMadeBySpecs` deletes every other session of the given Students with its audit
  rows (one transaction, `SET LOCAL session_replication_role = replica`, test DB only). The mirror was
  re-diffed against db-service `44b4cac6` on 2026-11-27: identical.
- **Session Notes submit (#551 slice #575, 2026-11-27):** `saveSessionNotes({ mode: "submit",
  openRequestKey, … })` checks the final rule (`validateSessionNotes(notes, "final", getTodayIST())`:
  the draft rule, Areas of concern and Immediate actions non-blank after trim, a date present and not
  after today in India) and then, in one `withTransaction`: (1) when `openRequestKey` is not null,
  `SELECT id FROM ai_test_insight_requests WHERE student_id = $1 AND request_key = $2 AND state =
  'completed'` — no row is `invalid` (`field: "openRequestKey"`, route 422) and nothing is written (the
  module reads that table in its own SQL; it still imports nothing from the Insight Request module);
  (2) `UPDATE ai_test_insight_sessions SET state = 'submitted'`, trimmed text (blank Other notes →
  null), `insight_request_id`, `school_id` / `program_id` / `academic_year` from the Student context
  (the page's `centre`) and `CURRENT_ACADEMIC_YEAR`, `submitted_at`, `revision + 1`, `updated_at`
  `WHERE student_id = $1 AND author_user_id = $2 AND revision = $3 AND state = 'draft' RETURNING id,
  revision` — zero rows is `stale` with the caller's draft revision (0 when none), so a second press of
  Submit never makes a second session; (3) `INSERT INTO ai_test_insight_session_note_audits
  (session_id, actor_user_id, action, revision, …) VALUES (…, 'submitted', <new revision>, …)` — no
  note text. Route `POST …/students/[studentId]/sessions` (edit): body `sessionDate`,
  `areasOfConcern`, `immediateActions`, `otherNotes`, `expectedRevision` (1 or more),
  `openRequestKey` (null or 1–200 characters), parsed by `parseSessionNotesSubmitRequest(raw,
  getTodayIST())`; 201 `{ sessionId, revision }`. The counts read is unchanged: the Tab and the
  Student card count the new `submitted` row. E2E cleanup order: sessions before requests (a submitted
  session's composite FK holds its request); the Submit specs' own `afterEach` does both in that order.
- **History timeline (#551 slice #576, 2026-11-28):** server-only `src/lib/ai-test-insights-history.ts`
  (`readTimeline(studentId, callerUserId)`) composes the timeline from two reads keyed by
  `student_id` only (no School, Program or year filter): `listSubmittedSessions` in the Session Notes
  module (`state = 'submitted'`; author name by the "Asked for by" rule — first + last name, else
  email — joined from `"user"`; `lastEditedAt` = newest `submitted_edited` audit `occurred_at`, null
  when none; times as `YYYY-MM-DDTHH:MM:SSZ`) and `listCompletedRequests` in the Insight Request
  module (`state = 'completed'`, the request view plus `id`). Dependencies run History → Session
  Notes and Insight Requests. A completed request whose `id` a submitted session's
  `insight_request_id` holds appears only inside that session's entry. The order is
  `orderTimeline` in the client-safe `src/lib/ai-test-insights-timeline.ts` (with the `TimelineEntry`
  type): day newest first (`session_date`; a request's `requested_at` day in India), then moment
  (`submitted_at` / `requested_at`), then sessions before Test Insights, then id descending.
  `GET …/sessions` fills `timeline` for every viewer; `isAuthor` is true only when the caller has
  `edit`, a User, and wrote the session. E2E: Asha's seeded rows (sessions by the Teacher and the
  seated Teacher over two years with declared text and `submitted_at`, one `submitted_edited` audit,
  a draft; requests with declared `requested_at`, the 14 Nov one recorded by her 14 Nov session, plus
  failed, no-data and running) and her expected entries, `AI_TEST_INSIGHTS_ASHA_HISTORY`, are in
  `e2e/helpers/ai-test-insights-fixtures.ts`; her counts are unchanged (3, 2, 14 Nov 2026).
- **View AI Summary in History (#551 slice #577, 2026-11-28):** no new read or route. Each Test Insight
  in the timeline (by itself or the one a session records) has "View AI Summary", which mounts the
  shared client piece `src/components/ai-test-insights/TestInsightSummary.tsx` (moved out of the AI
  Summary card, which now uses it too: text from part 1's `…/requests/[requestKey]/summary`, Download
  PDF through `…/pdf`, `TestInsightMadeBy`) and "Hide AI Summary" unmounts it. Both routes are reached
  with `aiTestInsightsRequestsUrl(studentId, centreId)`, the same URL the card gets, so the page's
  `centre` rides along. The text is read only on open; nothing polls, wakes or enqueues. The seeded
  fixture requests have no Item files, so the e2e "From History" specs (inside "AI Summary") use
  requests the fake generator completed for Esha. `next dev` mounts effects twice and aborts the first
  fetch, so a spec that counts reads counts `requestfinished`, not `request`.
- **Session Notes edit (#551 slice #578, 2026-11-28):** `saveSessionNotes({ mode: "edit", sessionId, … })`
  in the Session Notes module, one transaction: `SELECT … WHERE id = $1 AND student_id = $2 AND state =
  'submitted' FOR UPDATE` (none → `not_found`; another `author_user_id` → `not_author`; another revision
  → `stale` with the current one), then, when the trimmed fields (a blank Other notes is null) differ
  from the stored ones, `UPDATE … SET` the four fields, `revision + 1`, `updated_at` `WHERE id … AND
  student_id … AND author_user_id … AND revision = $4 AND state = 'submitted'` and one
  `submitted_edited` audit row at the new revision (no note text). Unchanged notes write nothing and
  return the same revision (`changed: false`). `submitted_at`, `insight_request_id`, School, Program,
  academic year and author are never in the SET. Route `PATCH …/sessions/[sessionId]` (body: the four
  fields and `expectedRevision` ≥ 1, `parseSessionNotesEditRequest`; the submit parser now builds on
  it) answers 200 `{ revision }`; ids are parsed by `parseAiTestInsightsId` (exported from the access
  module, the Student id's rule). `withAiTestInsightsStudent(Write)` now passes the route's `params`
  and an optional `logIds` (here `session=<id>`, or `invalid`). Page: History's author entries have
  Edit, which opens `SessionNotesEdit` (four fields through the shared `SessionNotesInputs`, also the
  form's; "Save changes" under the final rule, no autosave; Cancel; 409 → the other-tab message and
  "Reload notes"; other failures → `SESSION_NOTES_EDIT_FAILED_MESSAGE`). A save reads the timeline
  again and Sections calls `router.refresh()`, so the Student card's last date moves; the Session
  Notes form and draft are untouched. The submit and the edit share `sendSessionNotes` (in
  `SessionNotesInputs.tsx`); the stale text is `SESSION_NOTES_STALE_MESSAGE` in the rules module (the
  route helper uses it too). E2E "Session Notes › Edit" uses Bhavya with `addCompletedInsightRequest`
  and `addSubmittedInsightSession` (new fixture helpers: a spec's completed request with its own Item,
  and a submitted session by any author, both removed by the existing cleanups). An open edit
  survives a later read of the timeline since the PR #580 fixes (below).
- **Notes copy (#551 slice #579, 2026-11-28):** the Insight Request insert **reads
  `ai_test_insight_sessions`**: its `notes_snapshot` value is a scalar subquery the Session Notes
  module builds (`notesCopySql("$2", "$5")`, the insert's own Student and academic-year
  placeholders, so the params are unchanged), in the same `INSERT … VALUES` statement, so the copy
  and the row are one write. It is the only dependency of the Insight Request module on the Session
  Notes module (the Session Notes module still imports nothing from it). Selection: `state =
  'submitted'`, the same `student_id`, `academic_year` = `CURRENT_ACADEMIC_YEAR`, any author, `ORDER
  BY session_date DESC, submitted_at DESC, id DESC LIMIT 5`; `jsonb_agg(jsonb_build_object(…))` in
  that order with exactly `session_date` (`to_char(…, 'YYYY-MM-DD')`), `areas_of_concern`,
  `immediate_actions` and `other_notes` (null unless it has a non-space character), `COALESCE(…,
  '[]'::jsonb)`, so no notes is `[]`, never null. Nothing updates it afterwards; `existing`,
  `already_running` and `not_configured` run no insert. The request view never returns it and no
  log holds it. The fake generator checks it as AI Mentorship Guide does (avantifellows/ai-mentorship-guide#151):
  not a list of objects whose four fields are each a string, null or absent → `failed` /
  `invalid_request`, no Item (on a run and on a `completed` `/__fake/end`). E2E "Delivery › Notes
  copy" seeds Esha with `addInsightSessions` (declared sessions and hand-written copies in
  `AI_TEST_INSIGHTS_NOTES_COPY`, removed by `removeInsightSessionsMadeBySpecs`) and breaks a copy
  with `setInsightRequestNotesCopy`.
- **PR #580 review fixes (#551 part 2, 2026-11-28):** (1) **Drafts carry their id.** `readOwnDraft`
  returns `draftId`; `PUT …/sessions/draft` takes `draftId` (null or absent with `expectedRevision` 0,
  else required; 422 `draftId`) and answers `{ draftId, revision }`; `POST …/sessions` requires
  `draftId`. Both UPDATEs add `id = $8` / `id = $12` to their WHERE, because every new draft starts at
  revision 1: without the id a tab still holding an already-submitted draft A saved over, or
  submitted, the author's next draft B. (2) **History keeps its timeline across reads**: only the
  first read shows "Loading history…"; a later read keeps the last timeline (a failed one shows Retry
  above it), so open Edits and "View AI Summary" panels stay. An edit saves at the revision it was
  opened from and closes itself after a save or "Reload notes". (3) **Leaving**: Session Notes use
  the shared `useNotesNavigationGuard` (see `context/conventions.md`): an in-app link saves the
  pending draft first and goes on, and confirms when it cannot be saved (save fails again, stale, over
  the limit, submitting) or while a History edit holds unsaved changes (History reports it through
  `onUnsavedEditChange`; Sections passes it to the form as `unsavedEdit`). `DownloadPdf` carries
  `data-no-leave-guard` and downloads via a hidden iframe (removed after 60 s) so it never trips the
  guard. While no draft exists yet (revision 0) and all three text fields are blank, the form holds
  off autosave and flush (no PUT, no "Saved") and treats a prior `failed` status as `idle` (no stuck
  Retry alert or leave guard on an empty form); once a draft exists, clearing all text still autosaves
  and still shows failure and guards leaving. (4) `withAiTestInsightsStudent`
  resolves Student access inside its `try`: a database error there answers the route's JSON 500 and
  logs `student=unresolved`. Part 1's request opening (`ai-test-insights-request-routes.ts`), the
  tests route and the School list route do the same since PR #573 (30 Nov 2026). (5) The fields (and an edit's Cancel) are
  disabled while Submit or "Save changes" is sending. (6) `formatInsightSessionDate` takes its month
  from the same list as `formatInsightRequestTime`: September is "Sep" everywhere.
