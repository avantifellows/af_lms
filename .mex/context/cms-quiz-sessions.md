---
name: cms-quiz-sessions
description: The CMS-sourced quiz-session lifecycle (create / edit / regenerate) across af_lms, quiz-backend and db-service — which field lives in which store, the IST time convention, and the invariants that break silently. Load before touching quiz-session create, edit, regenerate, or session timing.
triggers:
  - "quiz session"
  - "cms session"
  - "chapter test"
  - "shuffle"
  - "show answers"
  - "show scores"
  - "review_immediate"
  - "session_end_time"
  - "answer visibility"
  - "regenerate"
  - "session occurrence"
  - "nex-gen-cms"
edges:
  - target: context/data-access.md
    condition: when deciding which backend a quiz-session field is written to
  - target: context/architecture.md
    condition: when tracing the request flow across af_lms / quiz-backend / db-service
  - target: patterns/db-service-write.md
    condition: when adding a session or occurrence write
last_updated: 2026-12-07
---

# CMS-sourced quiz sessions

Sessions built from the new CMS (`meta_data.cms_source === "nex-gen-cms"`, `CMS_SOURCE` in
`src/lib/cms-tests.ts`) are created synchronously by af_lms, replacing the legacy
SNS → etl-data-flow `sessionCreator` Lambda. Legacy sheet-driven sessions still go through
that Lambda, so **both paths are live** and must stay at feature parity.

**Retest flag (`meta_data.is_retest`, Nov 2026).** Both create routes (CMS and legacy template)
require `isRetest` (boolean) and store it; the create form asks "Have these students already
taken this paper?" with no default, hinting Yes when the earlier-session check found the paper
already ran for the chosen batches. The Edit dialog toggles it (session only, no quiz-doc
field). Session Manager (quiz-creator) asks the same question. The warehouse reads it as
`dim_session.session_is_retest` to keep retest sessions out of the Academic Level for everyone
in them, including students who sat only the retest. sessionCreator's `db_id` path updates
`meta_data` key by key, so the flag survives it; quiz-creator edits spread `meta_data`.

**Test types the picker offers** (`CMS_TEST_TYPES` in `src/lib/cms-tests.ts`): `chapter_test`
(Exam track → Grade → Subject → Chapter), and `major_test` / `full_syllabus_test` / `part_test` /
`mock_test` / `previous_year_test` (straight off Exam track + Grade). The list route forwards the type to
the CMS as `testtype-dropdown` and keeps only tests whose `subtype` matches exactly, so a CMS
type missing from this list is invisible in the LMS, with no error. `full_syllabus_test` was
added on 10 Nov 2026 when AIAT-05 (`JN-FST-2-26`) was authored as an FST and didn't show under
Major Test. `part_test`, `mock_test` and `previous_year_test` followed in Nov 2026 (#540).

The CMS subtype is stored as-is as the test format (session `meta_data.test_format`, and the
quiz's `test_format` that quiz-backend's `/quiz/from-cms` sets), so it must be a value in
quiz-backend's `TestFormat` enum, or quiz creation fails. The CMS called previous-year (NTA)
papers `nta_test`, which no downstream enum knows; nex-gen-cms #232 renamed the subtype to
`previous_year_test` and the 5 existing tests in prod (25 Nov 2026), so no mapping is needed.
Adding a CMS type is a picker-only change only when its subtype is already a `TestFormat`
value; otherwise rename it at the CMS or add it to the enum first. `homework_assignment` (none in
the CMS yet; downstream says `homework`) and `evaluation_test` (for teachers) stay out.
`previous_year_test` counts as a big test (Nov 2026), but only for engineering / medical
(JEE / NEET) streams: legacy CUET, NDA and CLAT practice PYQs use the same format. In af_lms it
is in `MAJOR_TEST_FORMATS`; the Score journey's cumulative-AL query drops non-JEE/NEET ones
(`PYQ_JEE_NEET_ONLY` in `bigquery.ts`, since the warehouse marks them "Not Eligible", a value
that query keeps), and student-support filters by the test's stream already. The same guard is
in etl-next's academic level / cutoffs (etl-next#243) and reporting's cumulative report
(reporting#109). Anything new that treats `previous_year_test` as a full test must keep it.

## The one thing that breaks silently: two homes per setting

Display/scoring settings exist in **two stores**, and only one of them is what students see:

| Setting | Session `meta_data` | Quiz doc | What the quiz player reads |
|---|---|---|---|
| shuffle | `shuffle` | `shuffle` | **quiz doc** |
| show scores | `show_scores` | `show_scores` | **quiz doc** |
| show answers | `show_answers` | **`review_immediate`** | **quiz doc** |
| name | session row `name` | `title` | quiz doc (display) |
| gurukul format | `gurukul_format_type` | — | *no quiz-doc home* |

Writing only the session `meta_data` makes the LMS UI look correct while the quiz behaves the
opposite way. That was a real shipped bug: the CMS create path wrote meta_data only, so every
chapter test ran with shuffle off and answers shown immediately regardless of the form
(`map_cms_test_to_quiz` hardcodes `shuffle: False`; the `Quiz` model defaults the other two to
True). Fixed by sending all three to `POST /quiz/from-cms`.

Note the rename: the form's **"show answers"** is the quiz doc's **`review_immediate`**, *not*
`display_solution`. It means "review answers immediately after submission" and is turned off
during concurrent testing so a later slot can't get answers from an earlier one.

etl-data-flow fixed the same gap for the Lambda path in `NewCmsInterface.configure_new_cms_quiz`
(2026-07-15). If you change settings behaviour, change both or they diverge.

## Answer visibility: the offset belongs to quiz-backend

`quiz.metadata.session_end_time` is **not** the session window end — it is the window end
**plus the quiz duration** (`time_limit.max`), i.e. the moment the last possible attempt could
finish. Storing the raw end opens a copying window for students still mid-test.

**quiz-backend owns that offset** (`app/services/quiz_time.py`, ported from the Lambda's
`_quiz_answer_visibility_end_time`). af_lms sends the **raw** window end. Pre-offsetting in the
LMS double-counts it.

If `session_end_time` is null the frontend never gates review, so `review_immediate=false`
silently shows answers immediately — send the window end on create *and* on timing edits.

## IST times: the `Z` is a lie, deliberately

`utcToISTDate` shifts a true-UTC instant by +5:30 and re-serializes with a `Z`. So
`2026-04-15T14:00:00.000Z` in the session row means **2:00 PM IST**. The session row and
`session_occurrence` both rely on that convention — don't "fix" it.

quiz-backend parses a *naive* datetime, so the quiz doc gets the bare wall-clock with the `Z`
dropped, via the single helper `istWallClockWindowEnd` (`src/lib/quiz-session-time.ts`). All
three paths (create / edit / regenerate) use it so they cannot drift.

## Portal gates on the occurrence, not the session row

`portal-backend` decides whether a quiz is open from **`session_occurrence`**, not the session
row. A timing edit that updates only the session row leaves the quiz opening and closing at the
**old** time while the LMS shows the new one.

Quiz sessions are `continuous` → exactly **one** occurrence per session. So:
`GET /session-occurrence?session_id=…` → `PATCH /session-occurrence/{id}`. af_lms owns this;
no etl-data-flow involvement. If the lookup returns `[]` the route **502s** rather than
returning 200 — a silent success here is the precise failure the sync exists to prevent.

## Regenerate is in-place and does not re-score

CMS sessions regenerate via `PUT /quiz/{id}/from-cms`, which re-ingests the corrected test into
the **same** quiz/set/question `_id`s so the session and already-submitted attempts stay linked.
The legacy SNS `regenerate_quiz` cannot rebuild a CMS quiz at all (it rebuilds from a sheet row)
and only parks the session in a stuck `pending`.

Two consequences to respect:

- **409 on structure change.** If the corrected test reorders questions or deletes-and-adds one,
  quiz-backend refuses rather than remapping answer keys onto the wrong questions. Surface that
  message verbatim — it needs a human decision, not a retry.
- **No re-scoring.** Attempts keep their original scores against the *old* answer key; scoring
  happens only at attempt time. The UI confirms this explicitly before proceeding. Re-scoring is
  unbuilt (Stream 3).

## Marking scheme lives per question, not on the session

A CMS test's marks are set per problem in the CMS (`pos_marks` / `neg_marks`, fractional allowed
since nex-gen-cms#234). quiz-backend's `/quiz/from-cms` builds them into each question set's
`marking_scheme`, and both quiz-backend and the ETL score from those. One test can carry several
schemes (JEE Advanced, partial marking), so a session-level `"correct,wrong"` string can't
describe it. af_lms therefore writes `meta_data.marking_scheme: ""` for CMS sessions. It used to
write a hardcoded `"4,-1"`, which misled people about CLAT's +1/-0.25. The key stays because
etl-data-flow `PostgresSessionCreator.create_row_from_session_data` reads it with no default.

Need a test's scheme? Read the quiz doc's `question_sets[].marking_scheme`, or BQ
`fact_student_test_results_question_level.marking_scheme_correct` / `_wrong` (per question).
Don't rebuild a session-level label (af_lms #615 tried it and was closed).

## Audit fields

`created_by` / `last_edited_by` / `last_edited_at` / `last_regenerated_by` /
`last_regenerated_at` live in session `meta_data`. etl-data-flow only ever **reads** them
(sheet round-trip + `session_action_audit.log_session_action`), so **whoever performs the action
writes them** — with the SNS hop gone, that is af_lms. Field names must match
`sessionCreator/session_action_audit.py`'s `ACTION_ACTOR_FIELDS`.

## Deploy order

quiz-backend ships **first**. The LMS edit path calls `PATCH /quiz/{id}` and the create path
sends the settings fields; if af_lms deploys first, CMS session edits 502 and create silently
falls back to defaults. `QUIZ_BACKEND_URL` must be set (Amplify staging + prod).

## Known debt

- **Orphan quiz on partial create failure** — the quiz is written to Mongo before the session
  row exists; if `/session` fails the quiz is orphaned and each retry builds another.
  quiz-backend has no `DELETE /quiz`.
- **Non-atomic regenerate** — question docs are written before the quiz doc, un-transactioned;
  a mid-loop infra failure leaves refreshed questions with a stale embedded grading subset.
- **Non-atomic edit** — session row / occurrence / quiz doc are three stores. Every write is an
  idempotent `$set`/PATCH, so a retry converges.

## Question / answer PDFs

Read the CMS test id with `getCmsTestId` (`src/lib/cms-tests.ts`), never `cms_test_id` raw:
Session Manager and sheet-script sessions store the CMS page URL there and the id in
`cms_source_id`. PDF links, regenerate and the duplicate check all depend on it.

Regional-language PDFs: `getCmsTestLanguages` (`src/lib/cms-test-languages.ts`) lists the
non-English languages on a test's problems (`problem_lang` → `language`); the picker gets them
from `/api/cms/tests`, session details from `/api/cms/test-languages`. `/api/cms/test-pdf?lang=hi`
forwards `lang_code` to the CMS, which prints English with that language underneath. The
CMS "(Bilingual)" tests are duplicates of the originals (same problems); they aren't needed.

Quiz language: the create form offers "English + <language>" when the selected CMS test has
one; af_lms sends `lang_code` to `POST /quiz/from-cms` and stores `meta_data.lang_code`;
regenerate re-sends it. quiz-backend (#187) shows the language under the English and grades on
the English answer key. **quiz-backend must deploy first**: older builds ignore `lang_code`,
which would leave a "Hindi" session with an English quiz. The sessionCreator Lambda (Session
Manager / sheet / scripts) reads the same `meta_data.lang_code`.

CMS tests have no stored PDF URLs. Both the create-form test picker and session details link to
`/api/cms/test-pdf?testId=…&type=questions|answers`, which fetches the CMS service PDF and
redirects to a short-lived presigned S3 copy. Build hrefs with `cmsTestPdfHrefs` in
`QuizSessionsTab.tsx`. The CMS caches rendered PDFs (nex-gen-cms#202), so repeat opens skip headless Chrome.

## Duplicate-session nudge

Sessions are batch-level, so the nudge is too. Selecting a paper in the create form looks up
earlier sessions of it in the school (`GET /api/quiz-sessions?cmsTestId=` for CMS, `?resourceId=`
for legacy templates) and keeps only those sharing a selected class batch. If any remain,
"When And How" and Create fold behind "Create a new session anyway". Disabled sessions are not
listed. **Extend** edits only the end time inline (`PATCH` with `endTime` alone; start, the
occurrence and the quiz doc follow the normal edit path), then closes the form and highlights the
session in that batch's list. The session list sorts by `end_time DESC` (not `updated_at`, which
result sync bumps long after a session ends), so an extended session rises to the top. The **Live only** toggle (`?status=live`) keeps enabled sessions and compares
against `now() AT TIME ZONE 'Asia/Kolkata'` because session times are IST wall-clock. The lookup fails open, so creation is
never blocked by it.

## Read by Curriculum Summary

Curriculum Summary v2 reads chapter-test sessions straight from Postgres
(`src/lib/curriculum-chapter-tests.ts`, #428) to derive Chapter Test Status. It relies on
`meta_data.cms_source`, `test_format` (`chapter_test`, not `combined_chapter_test`), `status`,
`grade`, the comma-separated `batch_id` list, `cms_test_id` / `cms_source_id`, the IST
wall-clock `start_time` / `end_time`, and `inserted_at` (UTC). Renaming or reshaping any of
those on the create path silently drops sessions from the Summary.

A session counts only when its `start_time` falls within the as-of date's academic year
(1 Apr–31 Mar), and only for an as-of date by whose end it had been created (`inserted_at`
converted to IST) or had started. Sessions keep no history, so this is how a past as-of
replays: a session created later never makes a Chapter Scheduled or Conducted for an earlier
as-of, and next year's cohort never counts for this year.
