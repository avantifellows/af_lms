# NVS Exam Data shares `student_exam_record` and `exam_occurrence`, with NVS switches in `lms_nvs_exam_config`

Decided by Deepansh (with Dhyanesh on product/UX points) on 7–10 Dec 2026 for #613.

NVS **Exam Applications** live in the shared DB Service-owned `student_exam_record` table alongside physical-centre and Blended Learning registrations, written through DB Service rather than a separate NVS table. `student_exam_record` is extended with `application_status` (`'applied'` default, `'not_applied'`), `not_applied_reason`, and per-session not-applied details for multi-session exams (JEE Mains). JEE Mains is shown as two **NVS Exams** ("JEE Mains Session 1" and "JEE Mains Session 2") on the **Exam Data Tab**, both backed by the Student's single `"JEE Mains"` `student_exam_record` row (`sessions_applied` + shared `application_number` + per-session not-applied). Audit history reuses `student_exam_record_history`.

Yearly exam registration windows (`exam_id`, `year`, `exam_session`, `registration_start_date`, `registration_end_date`) live in the shared DB Service-owned `exam_occurrence` table so physical centres, Blended Learning, and Futures v2 (`college-predictor`) can share one source of truth for exam dates. NVS-only admin switches (**Exam Preparing For** stream, *In To record* override, and school visibility) live in a small LMS-owned `lms_nvs_exam_config` table referencing `exam_occurrence_id`.

## Considered Options

- **Separate LMS-owned `lms_nvs_exam_applications` table.** Rejected. Leaves `student_exam_record` untouched, but splits competitive exam application data across two tables for NVS vs physical centres / Blended Learning, duplicating audit history and Airbyte sync setup and forcing future cross-program reporting to union two sources.
- **Shared `student_exam_record` for Applied only + a separate NVS side table for Not applied.** Rejected. Avoids filtering `'not_applied'` rows in existing readers, but splits one Student's status for an exam across two tables and requires cross-table coordination whenever a status flips between Applied and Not applied.
- **Put NVS UI switches directly on `exam_occurrence`, or store dates in a standalone `lms_nvs_exams` table.** Rejected. Adding NVS-only UI toggles (`in_to_record`, `visible`, NVS stream) to `exam_occurrence` pollutes a shared table that Futures v2 plans to use for general yearly exam metadata and college cutoffs; storing registration dates in an NVS-only table duplicates universal exam dates while `exam_occurrence` sits unused.

## Consequences

- `db-service` must ship its migration and API updates before `af_lms` deploys to staging or production:
  - Extend `student_exam_record` with `application_status`, `not_applied_reason`, and per-session not-applied storage; require `application_number` only when `'applied'`; support upsert/lookup by `(student_id, exam_id, exam_year)` when `application_number` is absent; track the new fields in `student_exam_record_history`; reject `exam_acknowledgement` uploads on `'not_applied'` rows and retire active acknowledgements if an `'applied'` row flips to `'not_applied'`.
  - Extend `exam_occurrence` with `registration_start_date` (typed date alongside `registration_end_date`) and a unique index on `(exam_id, year, COALESCE(exam_session, 0))`.
- Existing `af_lms` readers of `student_exam_record` (`src/lib/student-exam-records.ts`, `src/lib/blended-learning-jee-form.ts`, `src/lib/blended-learning-jee-password.ts`) must filter to `'applied'` rows (and the Blended Learning JEE form must flip a `'not_applied'` row to `'applied'` if submitted for a dual-enrolled student).
- Before production launch, `etl-next` (`int_student_exam_records.sql`, `fact_student_exam_details.sql`, and Airbyte schema refresh) must pass through `application_status` and `not_applied_reason` so `'not_applied'` rows are not misread as applications with missing numbers in BigQuery.
- Because `application_status` defaults to `'applied'` and `application_number` stays required for `'applied'`, legacy writers such as `etl-data-flow/flows/gsheets-to-db/student_exam_record.py` keep their existing validation without silently creating `'not_applied'` rows.
- Admin edits on `/admin/nvs-exams` write registration dates through DB Service (`/api/exam_occurrence`) and NVS switches directly to LMS Postgres (`lms_nvs_exam_config`).
